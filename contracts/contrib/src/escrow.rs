//! Asset-sale escrow state machine.
//!
//! The contract holds the buyer's `amount` of `token_address` while the escrow
//! is `Active`. On release the tokens go to the seller; on cancel they go back
//! to the buyer.
//!
//! An escrow moves from `Active` to exactly one of `Completed` (buyer
//! confirms release) or `Cancelled` (buyer or seller backs out) — never both,
//! since both actions require `Active` and leave the escrow in a terminal
//! state.

use soroban_sdk::token::Client as TokenClient;
use soroban_sdk::{contracttype, Address, Env};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum EscrowStatus {
    Active,
    Completed,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Escrow {
    pub escrow_id: u64,
    pub asset_id: u64,
    pub seller: Address,
    pub buyer: Address,
    pub amount: i128,
    pub token_address: Address,
    pub deadline: u64,
    pub status: EscrowStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Escrow(u64),
    NextEscrowId,
}

#[allow(clippy::too_many_arguments)]
pub fn create_escrow(
    env: Env,
    asset_id: u64,
    seller: Address,
    buyer: Address,
    amount: i128,
    token_address: Address,
    deadline: u64,
) -> u64 {
    buyer.require_auth();
    crate::pause::require_subsystem_not_paused(&env, crate::pause::Subsystem::Escrow);

    if amount <= 0 {
        crate::handle_error(&env, crate::Error::InvalidInput);
    }
    if deadline <= env.ledger().timestamp() {
        crate::handle_error(&env, crate::Error::InvalidInput);
    }

    let store = env.storage().persistent();

    // Server-generated, monotonically increasing id — the original API took
    // the id as a caller-supplied argument, which let a second call silently
    // overwrite an existing escrow.
    let escrow_id: u64 = store.get(&DataKey::NextEscrowId).unwrap_or(0);
    store.set(&DataKey::NextEscrowId, &(escrow_id + 1));

    // Pull the buyer's tokens into the contract.
    TokenClient::new(&env, &token_address).transfer(
        &buyer,
        &env.current_contract_address(),
        &amount,
    );

    let escrow = Escrow {
        escrow_id,
        asset_id,
        seller: seller.clone(),
        buyer: buyer.clone(),
        amount,
        token_address,
        deadline,
        status: EscrowStatus::Active,
    };
    store.set(&DataKey::Escrow(escrow_id), &escrow);

    crate::events::escrow_opened(&env, escrow_id, asset_id, &seller, &buyer, amount);

    escrow_id
}

pub fn confirm_release(env: Env, escrow_id: u64, caller: Address) {
    caller.require_auth();
    crate::pause::require_subsystem_not_paused(&env, crate::pause::Subsystem::Escrow);

    let store = env.storage().persistent();
    let key = DataKey::Escrow(escrow_id);
    let mut escrow: Escrow = store
        .get(&key)
        .unwrap_or_else(|| crate::handle_error(&env, crate::Error::EscrowNotFound));

    if caller != escrow.buyer {
        crate::handle_error(&env, crate::Error::Unauthorized);
    }
    if escrow.status != EscrowStatus::Active {
        crate::handle_error(&env, crate::Error::EscrowNotActive);
    }

    escrow.status = EscrowStatus::Completed;
    store.set(&key, &escrow);

    // Pay the seller from the contract's escrow balance.
    TokenClient::new(&env, &escrow.token_address).transfer(
        &env.current_contract_address(),
        &escrow.seller,
        &escrow.amount,
    );

    // Issue #1533 – escrow release adjusts staking rewards for the seller when staked.
    crate::staking::on_escrow_released(&env, escrow.asset_id, &escrow.seller, escrow.amount);

    crate::events::escrow_released(&env, escrow_id, &caller);
}

pub fn cancel_escrow(env: Env, escrow_id: u64, caller: Address) {
    caller.require_auth();
    crate::pause::require_subsystem_not_paused(&env, crate::pause::Subsystem::Escrow);

    let store = env.storage().persistent();
    let key = DataKey::Escrow(escrow_id);
    let mut escrow: Escrow = store
        .get(&key)
        .unwrap_or_else(|| crate::handle_error(&env, crate::Error::EscrowNotFound));

    if caller != escrow.buyer && caller != escrow.seller {
        crate::handle_error(&env, crate::Error::Unauthorized);
    }
    if escrow.status != EscrowStatus::Active {
        crate::handle_error(&env, crate::Error::EscrowNotActive);
    }
    // The buyer can always reclaim their funds. The seller can only cancel
    // once the deadline has passed, so they cannot unilaterally back out of
    // an escrow the buyer has not yet confirmed.
    if caller == escrow.seller && env.ledger().timestamp() < escrow.deadline {
        crate::handle_error(&env, crate::Error::EscrowDeadlineNotReached);
    }

    escrow.status = EscrowStatus::Cancelled;
    store.set(&key, &escrow);

    // Refund the buyer from the contract's escrow balance.
    TokenClient::new(&env, &escrow.token_address).transfer(
        &env.current_contract_address(),
        &escrow.buyer,
        &escrow.amount,
    );

    crate::events::escrow_cancelled(&env, escrow_id, &caller);
}

pub fn get_escrow(env: Env, escrow_id: u64) -> Escrow {
    env.storage()
        .persistent()
        .get(&DataKey::Escrow(escrow_id))
        .unwrap_or_else(|| crate::handle_error(&env, crate::Error::EscrowNotFound))
}
