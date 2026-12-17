//! A minimal price/valuation oracle, gated on an admin-managed allowlist.
//!
//! The admin authorizes reporter addresses with `add_oracle`; any authorized
//! address can then push a `ValuationEntry` for an asset. Only the last 10
//! entries per asset are retained.

use crate::DataKey as GlobalDataKey;
use soroban_sdk::{contracttype, Address, Env, String, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ValuationEntry {
    pub asset_id: u64,
    pub value: i128,
    pub currency: String,
    pub source: Address,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Oracle(Address),
    History(u64),
}

const MAX_HISTORY: u32 = 10;

fn require_admin(env: &Env, caller: &Address) {
    caller.require_auth();
    let admin: Address = env
        .storage()
        .persistent()
        .get(&GlobalDataKey::Admin)
        .unwrap_or_else(|| crate::handle_error(&env, crate::Error::NotInitialized));
    if *caller != admin {
        crate::handle_error(&env, crate::Error::Unauthorized);
    }
}

pub fn add_oracle(env: Env, caller: Address, oracle: Address) {
    require_admin(&env, &caller);

    env.storage()
        .persistent()
        .set(&DataKey::Oracle(oracle.clone()), &true);

    crate::events::oracle_added(&env, &oracle, &caller);
}

pub fn remove_oracle(env: Env, caller: Address, oracle: Address) {
    require_admin(&env, &caller);

    env.storage()
        .persistent()
        .remove(&DataKey::Oracle(oracle.clone()));

    crate::events::oracle_removed(&env, &oracle, &caller);
}

pub fn update_valuation(env: Env, source: Address, asset_id: u64, value: i128, currency: String) {
    source.require_auth();
    crate::pause::require_subsystem_not_paused(&env, crate::pause::Subsystem::Oracle);

    if value <= 0 {
        crate::handle_error(&env, crate::Error::InvalidInput);
    }

    if !env
        .storage()
        .persistent()
        .get(&DataKey::Oracle(source.clone()))
        .unwrap_or(false)
    {
        crate::handle_error(&env, crate::Error::Unauthorized);
    }

    let entry = ValuationEntry {
        asset_id,
        value,
        currency: currency.clone(),
        source: source.clone(),
        timestamp: env.ledger().timestamp(),
    };

    let key = DataKey::History(asset_id);
    let mut history: Vec<ValuationEntry> = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Vec::new(&env));

    history.push_back(entry);
    if history.len() > MAX_HISTORY {
        history.pop_front();
    }

    env.storage().persistent().set(&key, &history);

    crate::events::valuation_updated(&env, asset_id, value, &currency, &source);
}

pub fn get_latest_valuation(env: Env, asset_id: u64) -> ValuationEntry {
    let history: Vec<ValuationEntry> = env
        .storage()
        .persistent()
        .get(&DataKey::History(asset_id))
        .unwrap_or_else(|| Vec::new(&env));
    if history.is_empty() {
        crate::handle_error(&env, crate::Error::NotFound);
    }
    history
        .last()
        .unwrap_or_else(|| crate::handle_error(&env, crate::Error::NotFound))
}

/// Returns the most recent valuation for `asset_id`, or traps with `NotFound`
/// if the entry is older than `max_age_secs` seconds at the current ledger
/// time. Use this in any calculation that depends on a fresh price feed.
pub fn get_latest_valuation_fresh(env: Env, asset_id: u64, max_age_secs: u64) -> ValuationEntry {
    let entry = get_latest_valuation(env.clone(), asset_id);
    let now = env.ledger().timestamp();
    if is_stale(&entry, now, max_age_secs) {
        crate::handle_error(&env, crate::Error::NotFound);
    }
    entry
}

pub fn get_valuation_history(env: Env, asset_id: u64) -> Vec<ValuationEntry> {
    env.storage()
        .persistent()
        .get(&DataKey::History(asset_id))
        .unwrap_or_else(|| Vec::new(&env))
}

/// True when `entry` is older than `max_age` seconds at `now`.
///
/// Callers that feed a valuation into a calculation should reject stale
/// entries instead of using whatever was reported last.
pub fn is_stale(entry: &ValuationEntry, now: u64, max_age: u64) -> bool {
    now.saturating_sub(entry.timestamp) > max_age
}

/// Median of several sources' values (the upper middle value for an even
/// count), or `None` when there are no values.
///
/// Taking the median means one bad feed cannot move the result on its own.
#[allow(dead_code)]
pub fn median(values: &mut [i128]) -> Option<i128> {
    if values.is_empty() {
        return None;
    }
    values.sort_unstable();
    Some(values[values.len() / 2])
}
