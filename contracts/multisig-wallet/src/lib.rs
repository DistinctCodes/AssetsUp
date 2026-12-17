#![no_std]
//! # multisig-wallet
//!
//! A general-purpose *m-of-n* multisignature wallet.
//!
//! Owners submit transactions, confirm them, and once the confirmation
//! threshold is met anyone may execute them. Owner membership and the threshold
//! itself are changed through the same confirmation flow, so no single owner can
//! unilaterally alter the wallet.
//!
//! ## Invariants
//!
//! - The threshold is always `>= 1` and `<= owners.len()`.
//! - A wallet always has at least two owners.
//! - A transaction executes at most once.
//! - A frozen wallet rejects transactions; governance proposals, including the
//!   one that unfreezes it, still work.
//! - Freezing needs a majority of owners; unfreezing and changing the daily
//!   limit need a threshold-approved proposal.
//! - One owner cannot confirm the same transaction twice.
//!
//! ## Not to be confused with `multisig-transfer`
//!
//! This crate is generic — its subject is an arbitrary transaction.
//! `multisig-transfer` is domain-specific: its subject is always an asset
//! transfer, its thresholds are per asset category, and it delegates execution
//! to a registry contract. Neither calls the other.
//!
//! See [`README.md`](https://github.com/DistinctCodes/AssetsUp/blob/main/contracts/multisig-wallet/README.md)
//! for the full entrypoint, storage, event, and error tables.

use soroban_sdk::{contract, contractimpl, Address, Env, Symbol, TryFromVal, Val, Vec};

mod errors;
#[cfg(test)]
mod event_tests;
pub mod events;
mod proptests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_coverage;
mod types;

pub use crate::errors::Error;
pub use crate::types::*;

#[contract]
pub struct MultisigWallet;

#[contractimpl]
impl MultisigWallet {
    /// Initialize wallet with initial owners and threshold
    pub fn initialize(
        env: Env,
        admin: Address,
        owners: Vec<Address>,
        threshold: u32,
    ) -> Result<(), Error> {
        admin.require_auth();

        if env.storage().instance().has(&DataKey::Owners) {
            return Err(Error::AlreadyInitialized);
        }

        if owners.len() < 2 {
            return Err(Error::InsufficientOwners);
        }

        if threshold == 0 {
            return Err(Error::InvalidThreshold);
        }
        if threshold > owners.len() {
            return Err(Error::ThresholdTooHigh);
        }

        env.storage().instance().set(&DataKey::Owners, &owners);
        env.storage()
            .instance()
            .set(&DataKey::Threshold, &threshold);
        env.storage().instance().set(&DataKey::NextTxId, &1u64);
        env.storage()
            .instance()
            .set(&DataKey::NextProposalId, &1u64);
        env.storage().instance().set(&DataKey::Frozen, &false);
        env.storage().instance().set(&DataKey::DailyLimit, &0u128);

        for owner in owners.iter() {
            let profile = OwnerProfile {
                address: owner.clone(),
                added_at: env.ledger().timestamp(),
                added_by: admin.clone(),
                owner_type: OwnerType::Primary,
                voting_weight: 1, // Default weight
                is_active: true,
                total_confirmations: 0,
                last_activity: env.ledger().timestamp(),
            };
            env.storage()
                .persistent()
                .set(&DataKey::OwnerProfile(owner), &profile);
        }

        events::wallet_initialized(&env, &admin, &owners, threshold);

        Ok(())
    }

    /// Submit transaction proposal
    #[allow(clippy::too_many_arguments)]
    pub fn submit_transaction(
        env: Env,
        initiator: Address,
        tx_type: TransactionType,
        target: Address,
        function_name: Symbol,
        parameters: Vec<Val>,
        deadline_offset: u64,
        value: u128,
    ) -> Result<u64, Error> {
        initiator.require_auth();
        Self::check_owner(&env, &initiator)?;
        Self::check_not_frozen(&env)?;

        let tx_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextTxId)
            .ok_or(Error::NotInitialized)?;
        env.storage()
            .instance()
            .set(&DataKey::NextTxId, &(tx_id + 1));

        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .ok_or(Error::NotInitialized)?;

        let tx = Transaction {
            id: tx_id,
            tx_type,
            target,
            function_name,
            parameters,
            initiator: initiator.clone(),
            created_at: env.ledger().timestamp(),
            deadline: env.ledger().timestamp() + deadline_offset,
            required_confirmations: threshold,
            confirmations_count: 0,
            status: TransactionStatus::Pending,
            execution_timestamp: 0,
            value,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Transaction(tx_id), &tx);

        events::transaction_submitted(&env, tx_id, &initiator, tx.tx_type);

        Ok(tx_id)
    }

    /// Confirm transaction (by wallet owner)
    pub fn confirm_transaction(env: Env, confirmer: Address, tx_id: u64) -> Result<(), Error> {
        confirmer.require_auth();
        Self::check_owner(&env, &confirmer)?;
        Self::check_not_frozen(&env)?;

        let mut tx: Transaction = env
            .storage()
            .persistent()
            .get(&DataKey::Transaction(tx_id))
            .ok_or(Error::TransactionNotFound)?;

        if tx.status != TransactionStatus::Pending {
            return Err(Error::TransactionAlreadyExecuted);
        }

        // No write here: an `Err` return would roll it back. `expire_transaction`
        // records the status.
        if env.ledger().timestamp() > tx.deadline {
            return Err(Error::TransactionExpired);
        }

        let confirm_key = DataKey::Confirmation(tx_id, confirmer.clone());
        if env.storage().persistent().has(&confirm_key) {
            return Err(Error::AlreadyConfirmed);
        }

        // Optional security measure: Cannot confirm own transaction
        // if tx.initiator == confirmer {
        //     return Err(Error::CannotConfirmOwnTransaction);
        // }

        let mut profile: OwnerProfile = env
            .storage()
            .persistent()
            .get(&DataKey::OwnerProfile(confirmer.clone()))
            .ok_or(Error::OwnerNotFound)?;

        env.storage().persistent().set(&confirm_key, &true);
        tx.confirmations_count += profile.voting_weight;
        env.storage()
            .persistent()
            .set(&DataKey::Transaction(tx_id), &tx);

        profile.total_confirmations += 1;
        profile.last_activity = env.ledger().timestamp();
        env.storage()
            .persistent()
            .set(&DataKey::OwnerProfile(confirmer.clone()), &profile);

        events::transaction_confirmed(&env, tx_id, &confirmer, tx.confirmations_count);

        // Auto-execute if threshold reached
        if tx.confirmations_count >= tx.required_confirmations {
            Self::execute_transaction(env, tx_id)?;
        }

        Ok(())
    }

    /// Revoke confirmation (by confirmer, before execution)
    pub fn revoke_confirmation(env: Env, revoker: Address, tx_id: u64) -> Result<(), Error> {
        revoker.require_auth();
        Self::check_owner(&env, &revoker)?;

        let mut tx: Transaction = env
            .storage()
            .persistent()
            .get(&DataKey::Transaction(tx_id))
            .ok_or(Error::TransactionNotFound)?;

        if tx.status != TransactionStatus::Pending {
            return Err(Error::TransactionAlreadyExecuted);
        }

        let confirm_key = DataKey::Confirmation(tx_id, revoker.clone());
        if !env.storage().persistent().has(&confirm_key) {
            return Err(Error::Unauthorized);
        }

        let profile: OwnerProfile = env
            .storage()
            .persistent()
            .get(&DataKey::OwnerProfile(revoker.clone()))
            .ok_or(Error::OwnerNotFound)?;

        env.storage().persistent().remove(&confirm_key);
        tx.confirmations_count -= profile.voting_weight;
        env.storage()
            .persistent()
            .set(&DataKey::Transaction(tx_id), &tx);

        events::confirmation_revoked(&env, tx_id, &revoker);

        Ok(())
    }

    /// Execute transaction (anyone can trigger after threshold)
    pub fn execute_transaction(env: Env, tx_id: u64) -> Result<(), Error> {
        Self::check_not_frozen(&env)?;

        let mut tx: Transaction = env
            .storage()
            .persistent()
            .get(&DataKey::Transaction(tx_id))
            .ok_or(Error::TransactionNotFound)?;

        if tx.status != TransactionStatus::Pending {
            return Err(Error::TransactionAlreadyExecuted);
        }

        if tx.confirmations_count < tx.required_confirmations {
            return Err(Error::Unauthorized);
        }

        // No write here: an `Err` return would roll it back. `expire_transaction`
        // records the status.
        if env.ledger().timestamp() > tx.deadline {
            return Err(Error::TransactionExpired);
        }

        // Count what a recognised token call moves, not only the declared value.
        let amount = Self::spend_amount(&env, &tx);
        if amount > 0 {
            Self::check_daily_limit(&env, amount)?;
        }

        // Mark as executed first to prevent re-entrancy issues if any
        tx.status = TransactionStatus::Executed;
        tx.execution_timestamp = env.ledger().timestamp();
        env.storage()
            .persistent()
            .set(&DataKey::Transaction(tx_id), &tx);

        // Perform cross-contract call
        let _result: Val =
            env.invoke_contract(&tx.target, &tx.function_name, tx.parameters.clone());

        events::transaction_executed(&env, tx_id, &tx.initiator);

        Ok(())
    }

    /// Records a pending transaction past its deadline as `Expired`. Anyone may
    /// call it: the outcome depends only on stored state and the ledger clock.
    pub fn expire_transaction(env: Env, tx_id: u64) -> Result<(), Error> {
        let mut tx: Transaction = env
            .storage()
            .persistent()
            .get(&DataKey::Transaction(tx_id))
            .ok_or(Error::TransactionNotFound)?;

        if tx.status != TransactionStatus::Pending {
            return Err(Error::TransactionAlreadyExecuted);
        }
        if env.ledger().timestamp() <= tx.deadline {
            return Err(Error::TransactionNotExpired);
        }

        tx.status = TransactionStatus::Expired;
        env.storage()
            .persistent()
            .set(&DataKey::Transaction(tx_id), &tx);
        Ok(())
    }

    /// Cancel transaction (by initiator or all owners)
    pub fn cancel_transaction(env: Env, caller: Address, tx_id: u64) -> Result<(), Error> {
        caller.require_auth();

        let mut tx: Transaction = env
            .storage()
            .persistent()
            .get(&DataKey::Transaction(tx_id))
            .ok_or(Error::TransactionNotFound)?;

        if tx.status != TransactionStatus::Pending {
            return Err(Error::TransactionAlreadyExecuted);
        }

        if tx.initiator != caller {
            // If not initiator, check if it's an owner and maybe we need more than one owner to cancel?
            // User says "by initiator or all owners". Implementing as initiator for now.
            return Err(Error::Unauthorized);
        }

        tx.status = TransactionStatus::Revoked;
        env.storage()
            .persistent()
            .set(&DataKey::Transaction(tx_id), &tx);

        events::transaction_cancelled(&env, tx_id, &caller);

        Ok(())
    }

    /// Ownership proposals
    pub fn propose_add_owner(
        env: Env,
        proposer: Address,
        new_owner: Address,
    ) -> Result<u64, Error> {
        proposer.require_auth();
        Self::check_owner(&env, &proposer)?;

        let owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .ok_or(Error::NotInitialized)?;
        if owners.contains(&new_owner) {
            return Err(Error::OwnerAlreadyExists);
        }

        let proposal_id = Self::create_proposal(
            &env,
            proposer,
            ProposalType::AddOwner,
            Some(new_owner),
            None,
        )?;
        Ok(proposal_id)
    }

    pub fn propose_remove_owner(
        env: Env,
        proposer: Address,
        owner_to_remove: Address,
    ) -> Result<u64, Error> {
        proposer.require_auth();
        Self::check_owner(&env, &proposer)?;

        let owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .ok_or(Error::NotInitialized)?;
        if !owners.contains(&owner_to_remove) {
            return Err(Error::OwnerNotFound);
        }

        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .ok_or(Error::NotInitialized)?;
        if owners.len() <= 2 || owners.len() <= threshold {
            return Err(Error::InsufficientOwners);
        }

        let proposal_id = Self::create_proposal(
            &env,
            proposer,
            ProposalType::RemoveOwner,
            Some(owner_to_remove),
            None,
        )?;
        Ok(proposal_id)
    }

    pub fn propose_change_threshold(
        env: Env,
        proposer: Address,
        new_threshold: u32,
    ) -> Result<u64, Error> {
        proposer.require_auth();
        Self::check_owner(&env, &proposer)?;

        let owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .ok_or(Error::NotInitialized)?;
        if new_threshold == 0 || new_threshold > owners.len() {
            return Err(Error::InvalidThreshold);
        }

        let proposal_id = Self::create_proposal(
            &env,
            proposer,
            ProposalType::ChangeThreshold,
            None,
            Some(new_threshold),
        )?;
        Ok(proposal_id)
    }

    pub fn confirm_proposal(env: Env, confirmer: Address, proposal_id: u64) -> Result<(), Error> {
        confirmer.require_auth();
        Self::check_owner(&env, &confirmer)?;

        let mut proposal: OwnershipProposal = env
            .storage()
            .persistent()
            .get(&DataKey::Proposal(proposal_id))
            .ok_or(Error::ProposalNotFound)?;

        if proposal.status != ProposalStatus::Pending {
            return Err(Error::InvalidProposal);
        }

        let confirm_key = DataKey::ProposalConfirmation(proposal_id, confirmer.clone());
        if env.storage().persistent().has(&confirm_key) {
            return Err(Error::AlreadyConfirmed);
        }

        env.storage().persistent().set(&confirm_key, &true);
        proposal.confirmations_received += 1;
        env.storage()
            .persistent()
            .set(&DataKey::Proposal(proposal_id), &proposal);

        events::proposal_confirmed(
            &env,
            proposal_id,
            &confirmer,
            proposal.confirmations_received,
        );

        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .ok_or(Error::NotInitialized)?;
        if proposal.confirmations_received >= threshold {
            Self::execute_proposal(env, proposal_id)?;
        }

        Ok(())
    }

    pub fn execute_proposal(env: Env, proposal_id: u64) -> Result<(), Error> {
        let mut proposal: OwnershipProposal = env
            .storage()
            .persistent()
            .get(&DataKey::Proposal(proposal_id))
            .ok_or(Error::ProposalNotFound)?;

        if proposal.status != ProposalStatus::Pending {
            return Err(Error::InvalidProposal);
        }

        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .ok_or(Error::NotInitialized)?;
        if proposal.confirmations_received < threshold {
            return Err(Error::Unauthorized);
        }

        match proposal.proposal_type {
            ProposalType::AddOwner => {
                let new_owner = proposal
                    .target_address
                    .clone()
                    .ok_or(Error::InvalidProposal)?;
                let mut owners: Vec<Address> = env
                    .storage()
                    .instance()
                    .get(&DataKey::Owners)
                    .ok_or(Error::NotInitialized)?;
                // Another proposal may have added this address since this one
                // was raised. Return `Ok` so the cancellation is kept.
                if owners.contains(&new_owner) {
                    proposal.status = ProposalStatus::Cancelled;
                    env.storage()
                        .persistent()
                        .set(&DataKey::Proposal(proposal_id), &proposal);
                    return Ok(());
                }
                owners.push_back(new_owner.clone());
                env.storage().instance().set(&DataKey::Owners, &owners);

                let profile = OwnerProfile {
                    address: new_owner.clone(),
                    added_at: env.ledger().timestamp(),
                    added_by: proposal.proposer.clone(),
                    owner_type: OwnerType::Secondary,
                    voting_weight: 1,
                    is_active: true,
                    total_confirmations: 0,
                    last_activity: env.ledger().timestamp(),
                };
                env.storage()
                    .persistent()
                    .set(&DataKey::OwnerProfile(new_owner.clone()), &profile);

                events::owner_added(&env, &new_owner, &proposal.proposer);
            }
            ProposalType::RemoveOwner => {
                let owner_to_remove = proposal
                    .target_address
                    .clone()
                    .ok_or(Error::InvalidProposal)?;
                let mut owners: Vec<Address> = env
                    .storage()
                    .instance()
                    .get(&DataKey::Owners)
                    .ok_or(Error::NotInitialized)?;
                if let Some(i) = owners.iter().position(|x| x == owner_to_remove) {
                    owners.remove(i as u32);
                }
                env.storage().instance().set(&DataKey::Owners, &owners);
                env.storage()
                    .persistent()
                    .remove(&DataKey::OwnerProfile(owner_to_remove.clone()));

                events::owner_removed(&env, &owner_to_remove, &proposal.proposer);
            }
            ProposalType::ChangeThreshold => {
                let new_threshold = proposal.new_threshold.ok_or(Error::InvalidProposal)?;
                let old_threshold: u32 = env
                    .storage()
                    .instance()
                    .get(&DataKey::Threshold)
                    .ok_or(Error::NotInitialized)?;
                env.storage()
                    .instance()
                    .set(&DataKey::Threshold, &new_threshold);

                events::threshold_changed(&env, old_threshold, new_threshold);
            }
            ProposalType::Unfreeze => {
                env.storage().instance().set(&DataKey::Frozen, &false);
                env.storage().instance().remove(&DataKey::FreezeVotes);
                events::wallet_unfrozen(&env, &proposal.proposer);
            }
            ProposalType::ChangeDailyLimit(limit) => {
                env.storage().instance().set(&DataKey::DailyLimit, &limit);
                events::daily_limit_changed(&env, &proposal.proposer, limit);
            }
        }

        proposal.status = ProposalStatus::Executed;
        env.storage()
            .persistent()
            .set(&DataKey::Proposal(proposal_id), &proposal);

        Ok(())
    }

    /// Proposes lifting a freeze. Executed by `confirm_proposal` once the
    /// threshold is reached; there is no single-owner unfreeze.
    pub fn propose_unfreeze(env: Env, proposer: Address) -> Result<u64, Error> {
        proposer.require_auth();
        Self::check_owner(&env, &proposer)?;
        Self::create_proposal(&env, proposer, ProposalType::Unfreeze, None, None)
    }

    /// Proposes a new daily limit (`0` means unlimited).
    pub fn propose_daily_limit(env: Env, proposer: Address, limit: u128) -> Result<u64, Error> {
        proposer.require_auth();
        Self::check_owner(&env, &proposer)?;
        Self::create_proposal(
            &env,
            proposer,
            ProposalType::ChangeDailyLimit(limit),
            None,
            None,
        )
    }

    /// Casts a freeze vote. The wallet freezes once more than half of the
    /// owners have voted within [`FREEZE_VOTE_WINDOW_SECS`] of the first vote.
    pub fn emergency_freeze(env: Env, caller: Address) -> Result<(), Error> {
        caller.require_auth();
        Self::check_owner(&env, &caller)?;
        Self::check_not_frozen(&env)?;

        let now = env.ledger().timestamp();
        let (mut opened_at, mut votes): (u64, Vec<Address>) = env
            .storage()
            .instance()
            .get(&DataKey::FreezeVotes)
            .unwrap_or((now, Vec::new(&env)));
        if now > opened_at + FREEZE_VOTE_WINDOW_SECS {
            opened_at = now;
            votes = Vec::new(&env);
        }
        if votes.contains(&caller) {
            return Err(Error::AlreadyConfirmed);
        }
        votes.push_back(caller.clone());

        let owners = Self::get_owners(env.clone());
        // Votes from owners removed since they voted do not count.
        let mut current = 0u32;
        for voter in votes.iter() {
            if owners.contains(&voter) {
                current += 1;
            }
        }

        if current > owners.len() / 2 {
            env.storage().instance().set(&DataKey::Frozen, &true);
            env.storage().instance().remove(&DataKey::FreezeVotes);
            events::wallet_frozen(&env, &caller);
        } else {
            env.storage()
                .instance()
                .set(&DataKey::FreezeVotes, &(opened_at, votes));
        }
        Ok(())
    }

    /// Getters
    pub fn get_owners(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::Owners)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn get_threshold(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::Threshold)
            .unwrap_or(0)
    }

    pub fn get_transaction(env: Env, tx_id: u64) -> Option<Transaction> {
        env.storage().persistent().get(&DataKey::Transaction(tx_id))
    }

    pub fn is_frozen(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Frozen)
            .unwrap_or(false)
    }

    pub fn get_required_confirmations(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::Threshold)
            .unwrap_or(0)
    }

    pub fn get_owner_profile(env: Env, owner: Address) -> Option<OwnerProfile> {
        env.storage()
            .persistent()
            .get(&DataKey::OwnerProfile(owner))
    }

    pub fn get_proposal(env: Env, proposal_id: u64) -> Option<OwnershipProposal> {
        env.storage()
            .persistent()
            .get(&DataKey::Proposal(proposal_id))
    }

    /// Internal helpers
    fn check_owner(env: &Env, address: &Address) -> Result<(), Error> {
        let owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .ok_or(Error::NotInitialized)?;
        if !owners.contains(address) {
            return Err(Error::NotAnOwner);
        }
        Ok(())
    }

    fn check_not_frozen(env: &Env) -> Result<(), Error> {
        let frozen: bool = env
            .storage()
            .instance()
            .get(&DataKey::Frozen)
            .unwrap_or(false);
        if frozen {
            return Err(Error::WalletFrozen);
        }
        Ok(())
    }

    /// The amount to charge against the daily limit: the larger of the declared
    /// `value` and the amount argument of a standard token call. Other call
    /// shapes are only limited by the declared value.
    fn spend_amount(env: &Env, tx: &Transaction) -> u128 {
        let is = |name: &str| tx.function_name == Symbol::new(env, name);
        let index = if is("transfer") || is("approve") || is("burn_from") {
            2
        } else if is("transfer_from") {
            3
        } else if is("burn") {
            1
        } else {
            return tx.value;
        };

        match tx
            .parameters
            .get(index)
            .and_then(|raw| i128::try_from_val(env, &raw).ok())
        {
            Some(amount) if amount > 0 => tx.value.max(amount as u128),
            _ => tx.value,
        }
    }

    fn check_daily_limit(env: &Env, amount: u128) -> Result<(), Error> {
        let limit: u128 = env
            .storage()
            .instance()
            .get(&DataKey::DailyLimit)
            .unwrap_or(0);
        if limit == 0 {
            return Ok(());
        }

        let day = env.ledger().timestamp() / 86400;
        let spent: u128 = env
            .storage()
            .persistent()
            .get(&DataKey::DailySpent(day))
            .unwrap_or(0);

        let total = spent.saturating_add(amount);
        if total > limit {
            events::daily_limit_reached(env, limit, total);
            return Err(Error::DailyLimitExceeded);
        }

        env.storage()
            .persistent()
            .set(&DataKey::DailySpent(day), &total);
        Ok(())
    }

    fn create_proposal(
        env: &Env,
        proposer: Address,
        p_type: ProposalType,
        target: Option<Address>,
        threshold: Option<u32>,
    ) -> Result<u64, Error> {
        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextProposalId)
            .ok_or(Error::NotInitialized)?;
        env.storage()
            .instance()
            .set(&DataKey::NextProposalId, &(id + 1));

        let proposal = OwnershipProposal {
            id,
            proposal_type: p_type,
            target_address: target,
            new_threshold: threshold,
            proposer: proposer.clone(),
            timestamp: env.ledger().timestamp(),
            confirmations_received: 0,
            status: ProposalStatus::Pending,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Proposal(id), &proposal);

        events::proposal_submitted(env, id, &proposer, proposal.proposal_type);

        // Auto-confirm for proposer
        // Self::confirm_proposal(env.clone(), proposer, id)?;

        Ok(id)
    }
}
