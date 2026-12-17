use soroban_sdk::{contracttype, Address, BytesN, Env, Map, Vec};

use crate::ttl;
use crate::types::{ApprovalRule, TransferRequest};

#[contracttype]
#[derive(Clone, Debug)]
pub enum DataKey {
    Admin,                           // Address
    AssetRegistry,                   // Address
    NextRequestId,                   // u64
    Request(u64),                    // TransferRequest
    Rules,                           // Map<BytesN<32>, ApprovalRule>
    ApprovalFlags,                   // Map<(u64, Address), bool>
    ApprovalSignatures,              // Map<(u64, Address), BytesN<64>> (optional)
    AssetPendingRequest(BytesN<32>), // u64
    AssetHistory(BytesN<32>),        // Vec<u64>
    CategoryPending(BytesN<32>),     // Vec<u64>, only requests still Pending
    PendingAdmin,                    // Address (absent unless an admin transfer is in flight)

    Paused, // bool
}

/// Every setter below extends the entry's TTL *after* writing it.
///
/// Doing this here rather than only at the entrypoint matters: an entrypoint
/// that calls `ttl::extend_all` at the top extends what was already there, so
/// anything it writes afterwards would land at the network's
/// `min_persistent_entry_ttl` and only be rescued on the next call. Bumping on
/// write means a freshly created entry starts at the full window rather than
/// decaying from the minimum.
pub fn get_admin(e: &Env) -> Option<Address> {
    e.storage().persistent().get(&DataKey::Admin)
}

pub fn set_admin(e: &Env, admin: &Address) {
    e.storage().persistent().set(&DataKey::Admin, admin);
    ttl::extend_persistent(e, &DataKey::Admin);
}

pub fn get_pending_admin(e: &Env) -> Option<Address> {
    e.storage().persistent().get(&DataKey::PendingAdmin)
}

pub fn set_pending_admin(e: &Env, admin: &Address) {
    e.storage().persistent().set(&DataKey::PendingAdmin, admin);
    ttl::extend_persistent(e, &DataKey::PendingAdmin);
}

pub fn clear_pending_admin(e: &Env) {
    e.storage().persistent().remove(&DataKey::PendingAdmin);
}

pub fn is_paused(e: &Env) -> bool {
    e.storage()
        .persistent()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

pub fn set_paused(e: &Env, paused: bool) {
    e.storage().persistent().set(&DataKey::Paused, &paused);
    ttl::extend_persistent(e, &DataKey::Paused);
}

pub fn get_registry(e: &Env) -> Option<Address> {
    e.storage().persistent().get(&DataKey::AssetRegistry)
}

pub fn set_registry(e: &Env, registry: &Address) {
    e.storage()
        .persistent()
        .set(&DataKey::AssetRegistry, registry);
    ttl::extend_persistent(e, &DataKey::AssetRegistry);
}

pub fn next_request_id(e: &Env) -> u64 {
    e.storage()
        .persistent()
        .get(&DataKey::NextRequestId)
        .unwrap_or(1)
}

pub fn bump_request_id(e: &Env) -> u64 {
    let id = next_request_id(e);
    e.storage()
        .persistent()
        .set(&DataKey::NextRequestId, &(id + 1));
    ttl::extend_persistent(e, &DataKey::NextRequestId);
    id
}

pub fn get_request(e: &Env, id: u64) -> Option<TransferRequest> {
    let key = DataKey::Request(id);
    ttl::extend_persistent(e, &key);
    e.storage().persistent().get(&key)
}

pub fn set_request(e: &Env, request: &TransferRequest) {
    let key = DataKey::Request(request.request_id);
    e.storage().persistent().set(&key, request);
    ttl::extend_persistent(e, &key);
}

pub fn rules_map(e: &Env) -> Map<BytesN<32>, ApprovalRule> {
    e.storage()
        .persistent()
        .get(&DataKey::Rules)
        .unwrap_or(Map::new(e))
}

pub fn set_rules_map(e: &Env, m: &Map<BytesN<32>, ApprovalRule>) {
    e.storage().persistent().set(&DataKey::Rules, m);
    ttl::extend_persistent(e, &DataKey::Rules);
}

pub fn asset_pending(e: &Env, asset_id: &BytesN<32>) -> Option<u64> {
    let key = DataKey::AssetPendingRequest(asset_id.clone());
    ttl::extend_persistent(e, &key);
    e.storage().persistent().get(&key)
}

pub fn lock_asset(e: &Env, asset_id: &BytesN<32>, request_id: u64) {
    let key = DataKey::AssetPendingRequest(asset_id.clone());
    e.storage().persistent().set(&key, &request_id);
    ttl::extend_persistent(e, &key);
}

pub fn unlock_asset(e: &Env, asset_id: &BytesN<32>) {
    e.storage()
        .persistent()
        .remove(&DataKey::AssetPendingRequest(asset_id.clone()));
}

fn id_list(e: &Env, key: &DataKey) -> Vec<u64> {
    ttl::extend_persistent(e, key);
    e.storage().persistent().get(key).unwrap_or(Vec::new(e))
}

fn set_id_list(e: &Env, key: &DataKey, list: &Vec<u64>) {
    e.storage().persistent().set(key, list);
    ttl::extend_persistent(e, key);
}

pub fn asset_history(e: &Env, asset_id: &BytesN<32>) -> Vec<u64> {
    id_list(e, &DataKey::AssetHistory(asset_id.clone()))
}

pub fn push_asset_history(e: &Env, asset_id: &BytesN<32>, request_id: u64) {
    let key = DataKey::AssetHistory(asset_id.clone());
    let mut list = id_list(e, &key);
    list.push_back(request_id);
    set_id_list(e, &key, &list);
}

/// Ids of the requests in `category` that are still awaiting approval.
pub fn category_pending(e: &Env, category: &BytesN<32>) -> Vec<u64> {
    id_list(e, &DataKey::CategoryPending(category.clone()))
}

pub fn add_category_pending(e: &Env, category: &BytesN<32>, request_id: u64) {
    let key = DataKey::CategoryPending(category.clone());
    let mut list = id_list(e, &key);
    list.push_back(request_id);
    set_id_list(e, &key, &list);
}

pub fn remove_category_pending(e: &Env, category: &BytesN<32>, request_id: u64) {
    let key = DataKey::CategoryPending(category.clone());
    let mut list = id_list(e, &key);
    if let Some(index) = list.first_index_of(request_id) {
        list.remove(index);
        set_id_list(e, &key, &list);
    }
}
