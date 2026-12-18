use soroban_sdk::{contracttype, token, Address, BytesN, Env, Vec};

use crate::error::Error;

// ─── Settlement & Escrow Policy ───────────────────────────────────────────────
//
// `rent_per_period` and `deposit` are currently recorded on-chain for audit and
// agreement tracking only. This module does NOT perform automatic token
// transfers during `create_lease`, `return_leased_asset`, `cancel_lease`, or
// `expire_lease` unless an explicit escrow helper (`escrow_lease_deposit` /
// `release_lease_deposit`) is called with a configured Soroban token contract.
// Off-chain billing and disputes should treat these fields as contractual terms
// until on-chain token escrow is wired into the contract entrypoints.

// ─── Types ────────────────────────────────────────────────────────────────────

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LeaseStatus {
    Active,
    Returned,
    Cancelled,
    Expired,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Lease {
    pub lease_id: BytesN<32>,
    pub asset_id: BytesN<32>,
    pub lessor: Address,
    pub lessee: Address,
    pub start_timestamp: u64,
    pub end_timestamp: u64,
    pub rent_per_period: i128,
    pub deposit: i128,
    pub status: LeaseStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LeaseDepositEscrow {
    pub token: Address,
    pub depositor: Address,
    pub beneficiary: Address,
    pub amount: i128,
    pub released: bool,
}

// ─── Storage Keys ─────────────────────────────────────────────────────────────

#[contracttype]
pub enum DataKey {
    Lease(BytesN<32>),
    AssetActiveLease(BytesN<32>),
    LesseeLeases(Address),
    LeaseDepositEscrow(BytesN<32>),
}

// Leases follow the contract-wide persistent storage policy.
const LEASE_TTL_THRESHOLD: u32 = crate::ttl::PERSISTENT_THRESHOLD;
const LEASE_TTL_BUMP: u32 = crate::ttl::PERSISTENT_EXTEND_TO;

// ─── Internal helpers ─────────────────────────────────────────────────────────

fn bump_persistent<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
    env.storage()
        .persistent()
        .extend_ttl(key, LEASE_TTL_THRESHOLD, LEASE_TTL_BUMP);
}

fn load_lease(env: &Env, lease_id: &BytesN<32>) -> Result<Lease, Error> {
    let key = DataKey::Lease(lease_id.clone());
    let lease: Lease = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::LeaseNotFound)?;
    bump_persistent(env, &key);
    Ok(lease)
}

fn save_lease(env: &Env, lease: &Lease) {
    let key = DataKey::Lease(lease.lease_id.clone());
    env.storage().persistent().set(&key, lease);
    bump_persistent(env, &key);
}

fn set_asset_active_lease(env: &Env, asset_id: &BytesN<32>, lease_id: &BytesN<32>) {
    let key = DataKey::AssetActiveLease(asset_id.clone());
    env.storage().persistent().set(&key, lease_id);
    bump_persistent(env, &key);
}

fn clear_asset_active_lease(env: &Env, asset_id: &BytesN<32>) {
    env.storage()
        .persistent()
        .remove(&DataKey::AssetActiveLease(asset_id.clone()));
}

fn get_active_lease_id(env: &Env, asset_id: &BytesN<32>) -> Option<BytesN<32>> {
    let key = DataKey::AssetActiveLease(asset_id.clone());
    let id = env.storage().persistent().get(&key);
    if id.is_some() {
        bump_persistent(env, &key);
    }
    id
}

fn append_lessee_lease(env: &Env, lessee: &Address, lease_id: &BytesN<32>) {
    let key = DataKey::LesseeLeases(lessee.clone());
    let mut ids: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Vec::new(env));
    ids.push_back(lease_id.clone());
    env.storage().persistent().set(&key, &ids);
    bump_persistent(env, &key);
}

// ─── Public functions (called from lib.rs) ────────────────────────────────────

/// Record a new lease agreement on-chain.
///
/// Record-only settlement: `rent` and `deposit` are persisted on [`Lease`],
/// without transferring tokens automatically.
#[allow(clippy::too_many_arguments)]
pub fn create_lease(
    env: &Env,
    asset_id: BytesN<32>,
    lease_id: BytesN<32>,
    lessor: Address,
    lessee: Address,
    start: u64,
    end: u64,
    rent: i128,
    deposit: i128,
) -> Result<(), Error> {
    if end <= start || start < env.ledger().timestamp() {
        return Err(Error::InvalidTimestamps);
    }

    if rent < 0 || deposit < 0 {
        return Err(Error::InvalidInput);
    }

    if env
        .storage()
        .persistent()
        .has(&DataKey::Lease(lease_id.clone()))
    {
        return Err(Error::LeaseAlreadyExists);
    }

    if let Some(existing_id) = get_active_lease_id(env, &asset_id) {
        let existing = load_lease(env, &existing_id)?;
        if existing.status == LeaseStatus::Active {
            return Err(Error::AssetAlreadyLeased);
        }
    }

    let lease = Lease {
        lease_id: lease_id.clone(),
        asset_id: asset_id.clone(),
        lessor: lessor.clone(),
        lessee: lessee.clone(),
        start_timestamp: start,
        end_timestamp: end,
        rent_per_period: rent,
        deposit,
        status: LeaseStatus::Active,
    };

    save_lease(env, &lease);
    set_asset_active_lease(env, &asset_id, &lease_id);
    append_lessee_lease(env, &lessee, &lease_id);

    crate::events::lease_created(env, &lease_id, &asset_id, &lessor, &lessee);

    Ok(())
}

/// Optional explicit token-escrow helper for callers that want to lock a
/// lease's security deposit inside this contract after `create_lease`.
///
/// Not exposed as a contract entrypoint yet.
#[allow(dead_code)]
pub fn escrow_lease_deposit(
    env: &Env,
    lease_id: BytesN<32>,
    token_addr: Address,
) -> Result<(), Error> {
    let lease = load_lease(env, &lease_id)?;
    if lease.status != LeaseStatus::Active {
        return Err(Error::InvalidLeaseStatus);
    }
    if lease.deposit <= 0 {
        return Err(Error::InvalidInput);
    }

    let escrow_key = DataKey::LeaseDepositEscrow(lease_id.clone());
    if env.storage().persistent().has(&escrow_key) {
        return Err(Error::InvalidInput);
    }

    lease.lessee.require_auth();

    let client = token::Client::new(env, &token_addr);
    client.transfer(&lease.lessee, &env.current_contract_address(), &lease.deposit);

    let escrow = LeaseDepositEscrow {
        token: token_addr,
        depositor: lease.lessee,
        beneficiary: lease.lessor,
        amount: lease.deposit,
        released: false,
    };
    env.storage().persistent().set(&escrow_key, &escrow);
    bump_persistent(env, &escrow_key);

    Ok(())
}

/// Optional explicit escrow release on return, cancellation, or expiry.
///
/// The party giving up the deposit must authorize: the lessor for a refund to
/// the lessee, the lessee for a payout to the lessor.
///
/// Not exposed as a contract entrypoint yet.
#[allow(dead_code)]
pub fn release_lease_deposit(
    env: &Env,
    lease_id: BytesN<32>,
    recipient: Address,
) -> Result<(), Error> {
    let lease = load_lease(env, &lease_id)?;
    if lease.status == LeaseStatus::Active {
        return Err(Error::InvalidLeaseStatus);
    }

    let escrow_key = DataKey::LeaseDepositEscrow(lease_id);
    let mut escrow: LeaseDepositEscrow = env
        .storage()
        .persistent()
        .get(&escrow_key)
        .ok_or(Error::NotFound)?;

    if escrow.released {
        return Err(Error::InvalidInput);
    }

    if recipient == escrow.depositor {
        escrow.beneficiary.require_auth();
    } else if recipient == escrow.beneficiary {
        escrow.depositor.require_auth();
    } else {
        return Err(Error::Unauthorized);
    }

    // Record the release before the external call.
    escrow.released = true;
    env.storage().persistent().set(&escrow_key, &escrow);
    bump_persistent(env, &escrow_key);

    let client = token::Client::new(env, &escrow.token);
    client.transfer(&env.current_contract_address(), &recipient, &escrow.amount);

    Ok(())
}

pub fn return_leased_asset(env: &Env, lease_id: BytesN<32>, caller: Address) -> Result<(), Error> {
    let mut lease = load_lease(env, &lease_id)?;

    if caller != lease.lessor && caller != lease.lessee {
        return Err(Error::Unauthorized);
    }

    if lease.status != LeaseStatus::Active {
        return Err(Error::InvalidLeaseStatus);
    }

    lease.status = LeaseStatus::Returned;
    save_lease(env, &lease);
    clear_asset_active_lease(env, &lease.asset_id);

    if env.ledger().timestamp() < lease.end_timestamp {
        crate::events::lease_terminated_early(env, &lease_id, &caller, lease.end_timestamp);
    } else {
        crate::events::lease_returned(env, &lease_id, &caller);
    }

    Ok(())
}

pub fn cancel_lease(env: &Env, lease_id: BytesN<32>, caller: Address) -> Result<(), Error> {
    let mut lease = load_lease(env, &lease_id)?;

    if caller != lease.lessor {
        return Err(Error::Unauthorized);
    }

    if lease.status != LeaseStatus::Active {
        return Err(Error::InvalidLeaseStatus);
    }

    if env.ledger().timestamp() >= lease.start_timestamp {
        return Err(Error::LeaseAlreadyStarted);
    }

    lease.status = LeaseStatus::Cancelled;
    save_lease(env, &lease);
    clear_asset_active_lease(env, &lease.asset_id);

    crate::events::lease_cancelled(env, &lease_id, &caller);

    Ok(())
}

pub fn expire_lease(env: &Env, lease_id: BytesN<32>) -> Result<(), Error> {
    let mut lease = load_lease(env, &lease_id)?;

    if lease.status != LeaseStatus::Active {
        return Err(Error::InvalidLeaseStatus);
    }

    if env.ledger().timestamp() <= lease.end_timestamp {
        return Err(Error::LeaseNotExpired);
    }

    lease.status = LeaseStatus::Expired;
    save_lease(env, &lease);
    clear_asset_active_lease(env, &lease.asset_id);

    crate::events::lease_expired(env, &lease_id);

    Ok(())
}

pub fn get_lease(env: &Env, lease_id: BytesN<32>) -> Result<Lease, Error> {
    load_lease(env, &lease_id)
}

pub fn get_asset_active_lease(env: &Env, asset_id: BytesN<32>) -> Option<Lease> {
    get_active_lease_id(env, &asset_id).and_then(|id| load_lease(env, &id).ok())
}

pub fn get_lessee_leases(env: &Env, lessee: Address) -> Vec<BytesN<32>> {
    let key = DataKey::LesseeLeases(lessee);
    let ids: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Vec::new(env));
    if !ids.is_empty() {
        bump_persistent(env, &key);
    }
    ids
}
