use crate::error::Error;
use crate::types::{
    ActiveProposal, DetokenizationProposal, ExecutedProposal, RejectedProposal, TokenDataKey,
    TokenizedAsset,
};
use crate::voting;
use soroban_sdk::{Address, Env, Persistent, Vec};

/// Minimum delay between tokenizing an asset and proposing its detokenization.
///
/// Without it an asset could be tokenized and immediately unwound in the same
/// ledger or two, laundering ownership through the token layer. A week is long
/// enough that any such round-trip is visible off-chain before it completes.
pub const DETOKENIZE_COOLDOWN_SECONDS: u64 = 7 * 24 * 60 * 60;

fn remove_if_present<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(
    store: &soroban_sdk::storage::Persistent,
    key: &K,
) {
    if store.has(key) {
        store.remove(key);
    }
}

/// Propose detokenization (requires voting).
///
/// Callers must authorize `proposer` at the contract entrypoint before invoking.
pub fn propose_detokenization(env: &Env, asset_id: u64, proposer: Address) -> Result<u64, Error> {
    let store = env.storage().persistent();

    // Verify asset is tokenized
    let key = TokenDataKey::TokenizedAsset(asset_id);
    let tokenized_asset: TokenizedAsset = store.get(&key).ok_or(Error::AssetNotTokenized)?;

    // Enforce the post-tokenization cooldown using saturating arithmetic.
    let cooldown_until = tokenized_asset
        .tokenization_timestamp
        .saturating_add(DETOKENIZE_COOLDOWN_SECONDS);
    if env.ledger().timestamp() < cooldown_until {
        return Err(Error::DetokenizationCooldownActive);
    }

    // Reject duplicate active proposals; allow re-proposing after prior rejection/execution
    // only if the proposal state is not currently Active.
    let proposal_key = TokenDataKey::DetokenizationProposal(asset_id);
    if let Some(DetokenizationProposal::Active(_)) =
        store.get::<_, DetokenizationProposal>(&proposal_key)
    {
        return Err(Error::DetokenizationAlreadyProposed);
    }

    // Create proposal (asset_id is used as the deterministic proposal identifier).
    let proposal_id = asset_id;
    let timestamp = env.ledger().timestamp();

    let proposal = DetokenizationProposal::Active(ActiveProposal {
        proposal_id,
        proposer,
        created_at: timestamp,
    });

    store.set(&proposal_key, &proposal);

    Ok(proposal_id)
}

/// Execute detokenization if vote passed.
///
/// Removes all token holder records, locks, unclaimed dividends, metadata, and
/// tokenization state, then unlinks the underlying registry asset.
pub fn execute_detokenization(env: &Env, asset_id: u64, proposal_id: u64) -> Result<(), Error> {
    let store = env.storage().persistent();

    // Verify asset is tokenized
    let key = TokenDataKey::TokenizedAsset(asset_id);
    let tokenized_asset: TokenizedAsset = store.get(&key).ok_or(Error::AssetNotTokenized)?;

    // Verify proposal is active and matches the requested proposal_id
    let proposal_key = TokenDataKey::DetokenizationProposal(asset_id);
    let active_proposal = match store.get::<_, DetokenizationProposal>(&proposal_key) {
        Some(DetokenizationProposal::Active(active)) => active,
        _ => return Err(Error::InvalidProposal),
    };

    if active_proposal.proposal_id != proposal_id {
        return Err(Error::InvalidProposal);
    }

    // Check if proposal passed (strictly greater than 50% votes)
    let passed = voting::proposal_passed(env, asset_id, proposal_id)?;
    if !passed {
        return Err(Error::DetokenizationNotApproved);
    }

    // Save total supply for event before clearing
    let total_supply = tokenized_asset.total_supply;

    // Clear all votes BEFORE removing TokenizedAsset (voting module needs it)
    voting::clear_proposal_votes(env, asset_id, proposal_id)?;

    // Read holder list before removing holder-scoped entries
    let holders_list_key = TokenDataKey::TokenHoldersList(asset_id);
    let holders: Vec<Address> = store
        .get(&holders_list_key)
        .ok_or(Error::AssetNotTokenized)?;

    for holder in holders.iter() {
        remove_if_present(&store, &TokenDataKey::TokenHolder(asset_id, holder.clone()));
        remove_if_present(
            &store,
            &TokenDataKey::TokenLockedUntil(asset_id, holder.clone()),
        );
        remove_if_present(&store, &TokenDataKey::UnclaimedDividend(asset_id, holder));
    }

    remove_if_present(&store, &holders_list_key);
    remove_if_present(&store, &TokenDataKey::TransferRestriction(asset_id));
    remove_if_present(&store, &TokenDataKey::Whitelist(asset_id));
    remove_if_present(&store, &TokenDataKey::TokenMetadata(asset_id));
    remove_if_present(&store, &key);

    // The registry asset is no longer represented by tokens, so it can be
    // transferred and retired again.
    crate::tokenization::unlink_registry_asset(env, asset_id);

    // Update proposal to executed
    let timestamp = env.ledger().timestamp();
    let executed_proposal = DetokenizationProposal::Executed(ExecutedProposal {
        proposal_id,
        executed_at: timestamp,
    });
    store.set(&proposal_key, &executed_proposal);

    // Emit event: (asset_id, proposal_id, total_supply_removed)
    crate::events::asset_detokenized(env, asset_id, proposal_id, total_supply);

    Ok(())
}

/// Reject an active detokenization proposal and clear its votes.
#[allow(dead_code)]
pub fn reject_detokenization(env: &Env, asset_id: u64) -> Result<(), Error> {
    let store = env.storage().persistent();

    // Verify asset is tokenized
    let key = TokenDataKey::TokenizedAsset(asset_id);
    let _: TokenizedAsset = store.get(&key).ok_or(Error::AssetNotTokenized)?;

    let proposal_key = TokenDataKey::DetokenizationProposal(asset_id);
    let proposal: DetokenizationProposal =
        store.get(&proposal_key).ok_or(Error::InvalidProposal)?;

    match proposal {
        DetokenizationProposal::Active(ActiveProposal { proposal_id, .. }) => {
            let timestamp = env.ledger().timestamp();
            let rejected_proposal = DetokenizationProposal::Rejected(RejectedProposal {
                proposal_id,
                rejected_at: timestamp,
            });
            store.set(&proposal_key, &rejected_proposal);

            voting::clear_proposal_votes(env, asset_id, proposal_id)?;

            Ok(())
        }
        _ => Err(Error::InvalidProposal),
    }
}

/// Get detokenization proposal status.
pub fn get_detokenization_proposal(
    env: &Env,
    asset_id: u64,
) -> Result<DetokenizationProposal, Error> {
    let store = env.storage().persistent();

    let key = TokenDataKey::DetokenizationProposal(asset_id);
    store.get(&key).ok_or(Error::InvalidProposal)
}

/// Check if detokenization is currently active.
pub fn is_detokenization_active(env: &Env, asset_id: u64) -> Result<bool, Error> {
    let store = env.storage().persistent();

    let key = TokenDataKey::DetokenizationProposal(asset_id);
    match store.get::<_, DetokenizationProposal>(&key) {
        Some(DetokenizationProposal::Active(_)) => Ok(true),
        _ => Ok(false),
    }
}