#![no_std]
//! # asset-maintenance
//!
//! Records asset maintenance history, schedules, warranties, service
//! providers, and alerts on-chain.
//!
//! The maintenance history is intended as **audit evidence**: records are
//! appended, never rewritten. Assets are referenced by `u64` id.
//!
//! ## Invariants
//!
//! - Maintenance history is append-only — no entrypoint removes or rewrites an
//!   existing [`MaintenanceRecord`].
//! - [`AssetStats`] is a derived rollup (total cost, downtime, service count,
//!   health score) maintained alongside the history.
//! - Health scores are expressed on a 1–100 scale.
//!
//! ## Error handling
//!
//! Failures trap with a typed [`Error`] (`contracterror`) so callers can match
//! on specific codes (shared 1–99 and asset-maintenance 500–599).
//!
//! See [`README.md`](https://github.com/DistinctCodes/AssetsUp/blob/main/contracts/asset-maintenance/README.md)
//! for the full entrypoint, storage, and event tables.

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, String, Vec};

mod admin_transfer_tests;
pub mod error;
pub mod events;
pub mod pause;
mod proptests;
mod test;
mod tests_coverage;
pub mod ttl;

pub use crate::error::{handle_error, Error};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MaintenanceType {
    Preventive,
    Corrective,
    Emergency,
    Inspection,
    Upgrade,
    Calibration,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AlertType {
    ServiceDue,
    WarrantyExpiring,
    IssueDetected,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AlertSeverity {
    Low,
    Medium,
    High,
    Critical,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum WarrantyStatus {
    Active,
    Expired,
    Voided,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PriorityLevel {
    Low,
    Medium,
    High,
    Urgent,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MaintenanceRecord {
    pub record_id: u64,
    pub asset_id: u64,
    pub maintenance_type: MaintenanceType,
    pub provider: Address,
    pub technician_id: String,
    pub service_date: u64,
    pub duration_hours: u32,
    pub description: String,
    pub parts_replaced: Vec<String>,
    pub labor_cost: i128,
    pub parts_cost: i128,
    pub total_cost: i128,
    pub location: String,
    pub condition_before: u32, // 1-10
    pub condition_after: u32,  // 1-10
    pub issues_found: String,
    pub issues_resolved: String,
    pub next_recommendation: String,
    pub documents_ipfs: Vec<String>,
    pub quality_rating: u32, // 1-10
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RecordStatus {
    Void,
    Amended,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecordAnnotation {
    pub status: RecordStatus,
    pub reason: String,
    pub actor: Address,
    pub timestamp: u64,
    pub correction_index: Option<u32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScheduledMaintenance {
    pub asset_id: u64,
    pub maintenance_type: MaintenanceType,
    pub frequency_days: u32,
    pub last_service_date: u64,
    pub next_service_due: u64,
    pub provider_assigned: Address,
    pub reminder_days: u32,
    pub auto_schedule: bool,
    pub priority: PriorityLevel,
    pub estimated_cost: i128,
    pub estimated_duration: u32,
    pub required_parts: Vec<String>,
    pub special_instructions: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProviderProfile {
    pub address: Address,
    pub name: String,
    pub specialization: Vec<String>,
    pub certification_details: String,
    pub total_services: u32,
    pub average_rating: u32, // scaled by 100 or something if fractional, but requirement says 1-10
    pub registration_timestamp: u64,
    pub is_active: bool,
    pub contact_hash: String,
    pub service_area: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WarrantyInfo {
    pub asset_id: u64,
    pub provider: String,
    pub warranty_type: String, // Manufacturer, Extended, Third-party
    pub start_date: u64,
    pub end_date: u64,
    pub coverage_details: String,
    pub terms_hash: String,
    pub claim_count: u32,
    pub max_claims: u32,
    pub status: WarrantyStatus,
    pub is_transferable: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MaintenanceAlert {
    pub asset_id: u64,
    pub alert_type: AlertType,
    pub severity: AlertSeverity,
    pub message: String,
    pub due_date: u64,
    pub acknowledged: bool,
    pub acknowledged_by: Address,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    /// Address nominated as the next admin but not yet accepted. Absent when
    /// no transfer is in flight.
    PendingAdmin,
    AssetRegistry,
    Paused,
    BurnedAsset(u64),
    Provider(Address),
    MaintenanceHistory(u64),  // asset_id -> Vec<MaintenanceRecord>
    MaintenanceSchedule(u64), // asset_id -> ScheduledMaintenance
    Warranty(u64),            // asset_id -> WarrantyInfo
    Alerts(u64),              // asset_id -> Vec<MaintenanceAlert>
    AssetStats(u64),          // asset_id -> AssetStats (downtime, total cost, etc.)
    RecordAnnotation(u64, u32),
    AnnotatedIndices(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetStats {
    pub total_cost: i128,
    pub total_downtime_hours: u64,
    pub service_count: u32,
    pub health_score: u32, // 1-100
}

/// Largest page any list getter returns, however large a `limit` is asked for.
///
/// Histories and alert lists only ever grow, so an unbounded getter eventually
/// exceeds Soroban's per-invocation read limits and can no longer be called for
/// a long-lived asset. Page with the `*_page` getters.
pub const MAX_PAGE_SIZE: u32 = 50;

/// Most records `add_maintenance_records_batch` accepts in one call.
pub const MAX_BATCH_SIZE: u32 = 25;

/// The `[start, start + limit)` window of `list`, with `limit` capped at
/// [`MAX_PAGE_SIZE`]. A `start` past the end gives an empty page.
fn page_of<T>(list: &Vec<T>, start: u32, limit: u32) -> Vec<T>
where
    T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>
        + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>
        + Clone,
{
    let len = list.len();
    let from = start.min(len);
    let to = from.saturating_add(limit.min(MAX_PAGE_SIZE)).min(len);
    list.slice(from..to)
}

#[contract]
pub struct AssetMaintenanceContract;

#[contractimpl]
#[warn(missing_docs)]
impl AssetMaintenanceContract {
    /// Loads the stored admin and requires its authorization.
    ///
    /// Several entrypoints mutate registry-level data without taking a caller
    /// argument, so the stored admin is the only principal this contract can
    /// authenticate against without an ABI change. A finer-grained model —
    /// letting the asset owner manage their own warranty, for instance — needs
    /// the asset-registry integration this contract does not have yet.
    fn require_admin(env: &Env) {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| handle_error(env, Error::NotInitialized));
        admin.require_auth();
    }

    fn require_not_paused(env: &Env) {
        pause::require_not_paused(env);
    }

    /// Initializes the contract with `admin` and the asset `registry` address.
    ///
    /// Auth: `admin` must authorize. Traps if already initialized. Emits `contract_initialized`.
    pub fn initialize(env: Env, admin: Address, registry: Address) {
        // Without this, whoever calls initialize first becomes admin of a freshly
        // deployed contract, regardless of who deployed it.
        admin.require_auth();

        ttl::extend_instance(&env);

        if env.storage().persistent().has(&DataKey::Admin) {
            handle_error(&env, Error::AlreadyInitialized);
        }
        env.storage().persistent().set(&DataKey::Admin, &admin);
        env.storage()
            .persistent()
            .set(&DataKey::AssetRegistry, &registry);

        // Extend on write, not only on read: a freshly written entry gets the
        // network's minimum lifetime, which is short.
        ttl::extend_persistent(&env, &DataKey::Admin);
        ttl::extend_persistent(&env, &DataKey::AssetRegistry);

        events::contract_initialized(&env, &admin, &registry);
    }

    /// The stored admin, or a typed `NotInitialized` error.
    fn load_admin(env: &Env) -> Address {
        env.storage()
            .persistent()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| handle_error(env, Error::NotInitialized))
    }

    /// Step one of a two-step admin transfer: nominate `new_admin`.
    ///
    /// Does **not** change the admin. The role only moves when the nominee
    /// calls [`Self::accept_admin`], which proves the address is reachable and
    /// controlled, so a mistyped address can never take over or brick the
    /// admin-only entrypoints (provider registration, warranties, ...).
    ///
    /// Authorized by the current admin. Calling it again replaces a proposal in
    /// flight. Errors: `NotInitialized`, `InvalidAdmin` (the nominee is the
    /// current admin). Emits `admin_proposed`.
    pub fn propose_admin(env: Env, new_admin: Address) {
        ttl::extend_instance(&env);

        let current = Self::load_admin(&env);
        current.require_auth();

        if new_admin == current {
            handle_error(&env, Error::InvalidAdmin);
        }

        env.storage()
            .persistent()
            .set(&DataKey::PendingAdmin, &new_admin);
        ttl::extend_persistent(&env, &DataKey::PendingAdmin);

        events::admin_proposed(&env, &current, &new_admin);
    }

    /// Step two: the nominee accepts, and only then does the role move.
    ///
    /// Authorized by the *incoming* address; the previous admin loses every
    /// admin right immediately because each check reads the stored admin.
    /// Errors: `NoPendingAdminProposal`, `NotInitialized`. Emits
    /// `admin_changed`.
    pub fn accept_admin(env: Env) {
        ttl::extend_instance(&env);

        let pending: Address = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .unwrap_or_else(|| handle_error(&env, Error::NoPendingAdminProposal));
        pending.require_auth();

        let old = Self::load_admin(&env);
        env.storage().persistent().set(&DataKey::Admin, &pending);
        ttl::extend_persistent(&env, &DataKey::Admin);
        env.storage().persistent().remove(&DataKey::PendingAdmin);

        events::admin_changed(&env, &old, &pending);
    }

    /// Withdraws a pending proposal. Only the current admin may cancel.
    /// Errors: `NotInitialized`, `NoPendingAdminProposal`. Emits
    /// `admin_proposal_cancelled`.
    pub fn cancel_admin_proposal(env: Env) {
        ttl::extend_instance(&env);

        let current = Self::load_admin(&env);
        current.require_auth();

        let pending: Address = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .unwrap_or_else(|| handle_error(&env, Error::NoPendingAdminProposal));
        env.storage().persistent().remove(&DataKey::PendingAdmin);

        events::admin_proposal_cancelled(&env, &current, &pending);
    }

    /// The address currently nominated to become admin, if any.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        ttl::extend_persistent(&env, &DataKey::PendingAdmin);
        env.storage().persistent().get(&DataKey::PendingAdmin)
    }

    /// The current admin.
    pub fn get_admin(env: Env) -> Address {
        ttl::extend_persistent(&env, &DataKey::Admin);
        Self::load_admin(&env)
    }

    /// Pauses maintenance writes. Authorized by the admin; works while paused.
    pub fn pause_contract(env: Env, caller: Address) {
        pause::pause(&env, &caller);
    }

    /// Lifts the emergency pause. Authorized by the admin.
    pub fn unpause_contract(env: Env, caller: Address) {
        pause::unpause(&env, &caller);
    }

    /// Whether maintenance writes are currently paused.
    pub fn is_paused(env: Env) -> bool {
        pause::is_paused(&env)
    }

    /// Marks an asset as burned or detokenized. Authorized by the admin.
    pub fn mark_asset_burned(env: Env, asset_id: u64) {
        Self::require_not_paused(&env);
        let admin = Self::load_admin(&env);
        admin.require_auth();

        env.storage()
            .persistent()
            .set(&DataKey::BurnedAsset(asset_id), &true);
        ttl::extend_persistent(&env, &DataKey::BurnedAsset(asset_id));

        events::asset_marked_burned(&env, asset_id, &admin);
    }

    /// Whether `asset_id` was marked as burned.
    pub fn is_asset_burned(env: Env, asset_id: u64) -> bool {
        Self::is_burned(&env, asset_id)
    }

    /// Registers a maintenance service provider.
    ///
    /// Auth: the stored admin. Traps with `NotInitialized` before `init`. Emits `provider_registered`.
    pub fn register_provider(env: Env, provider: ProviderProfile) {
        Self::require_not_paused(&env);
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| handle_error(&env, Error::NotInitialized));
        admin.require_auth();

        // Fail if the provider already exists; use update_provider or
        // reactivate_provider for the other cases.
        if env
            .storage()
            .persistent()
            .has(&DataKey::Provider(provider.address.clone()))
        {
            handle_error(&env, Error::AlreadyExists);
        }

        env.storage()
            .persistent()
            .set(&DataKey::Provider(provider.address.clone()), &provider);

        events::provider_registered(&env, &provider.address);
    }

    /// Replaces an existing active provider's profile without changing is_active.
    ///
    /// Auth: the stored admin. Traps with `ProviderNotRegistered` if the provider
    /// does not exist. Emits `provider_registered`.
    pub fn update_provider(env: Env, provider: ProviderProfile) {
        Self::require_not_paused(&env);
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| handle_error(&env, Error::NotInitialized));
        admin.require_auth();

        let existing: ProviderProfile = env
            .storage()
            .persistent()
            .get(&DataKey::Provider(provider.address.clone()))
            .unwrap_or_else(|| handle_error(&env, Error::ProviderNotRegistered));

        // Preserve the active/inactive state — only reactivate_provider re-enables.
        let mut updated = provider.clone();
        updated.is_active = existing.is_active;

        env.storage()
            .persistent()
            .set(&DataKey::Provider(updated.address.clone()), &updated);

        events::provider_registered(&env, &updated.address);
    }

    /// Re-enables a previously deactivated provider.
    ///
    /// Auth: the stored admin. Traps with `ProviderNotRegistered` if the provider
    /// does not exist. Emits `provider_registered`.
    pub fn reactivate_provider(env: Env, provider_address: Address) {
        Self::require_not_paused(&env);
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| handle_error(&env, Error::NotInitialized));
        admin.require_auth();

        let mut provider: ProviderProfile = env
            .storage()
            .persistent()
            .get(&DataKey::Provider(provider_address.clone()))
            .unwrap_or_else(|| handle_error(&env, Error::ProviderNotRegistered));

        provider.is_active = true;
        env.storage()
            .persistent()
            .set(&DataKey::Provider(provider_address.clone()), &provider);

        events::provider_registered(&env, &provider_address);
    }

    /// Deactivates a provider so it can no longer file records.
    ///
    /// Auth: the stored admin. Traps with `NotInitialized` before `init`. Emits `provider_deactivated` when a registered provider was deactivated.
    pub fn deactivate_provider(env: Env, provider_address: Address) {
        Self::require_not_paused(&env);
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| handle_error(&env, Error::NotInitialized));
        admin.require_auth();

        if let Some(mut provider) = env
            .storage()
            .persistent()
            .get::<_, ProviderProfile>(&DataKey::Provider(provider_address.clone()))
        {
            provider.is_active = false;
            env.storage()
                .persistent()
                .set(&DataKey::Provider(provider_address.clone()), &provider);

            events::provider_deactivated(&env, &provider_address);
        }
    }

    /// Appends a maintenance record to the asset's history and updates its rollup stats.
    ///
    /// Auth: `record.provider` must authorize. Traps unless the provider is registered (`ProviderNotRegistered`) and active, the service date is not in the future, costs are non-negative, at most 999,999,999,999 each and `labor_cost + parts_cost == total_cost`, and the condition and quality ratings are 1-10. Emits `maintenance_recorded`.
    pub fn add_maintenance_record(env: Env, record: MaintenanceRecord) {
        Self::require_not_paused(&env);
        record.provider.require_auth();
        Self::append_authorized_record(&env, &record);
        events::maintenance_recorded(&env, &record);
    }

    fn append_authorized_record(env: &Env, record: &MaintenanceRecord) {
        let provider_data: ProviderProfile = env
            .storage()
            .persistent()
            .get(&DataKey::Provider(record.provider.clone()))
            .unwrap_or_else(|| handle_error(env, Error::ProviderNotRegistered));
        if !provider_data.is_active {
            handle_error(env, Error::ProviderInactive);
        }

        Self::validate_record(env, record);
        Self::append_record(env, record);
    }

    fn validate_record(env: &Env, record: &MaintenanceRecord) {
        if record.service_date > env.ledger().timestamp() {
            handle_error(env, Error::InvalidArguments);
        }
        if record.labor_cost < 0 || record.parts_cost < 0 || record.total_cost < 0 {
            handle_error(env, Error::InvalidArguments);
        }
        let max_cost: i128 = 999_999_999_999;
        if record.labor_cost > max_cost
            || record.parts_cost > max_cost
            || record.total_cost > max_cost
        {
            handle_error(env, Error::InvalidArguments);
        }
        if record.labor_cost + record.parts_cost != record.total_cost {
            handle_error(env, Error::InvalidArguments);
        }
        if record.condition_before < 1
            || record.condition_before > 10
            || record.condition_after < 1
            || record.condition_after > 10
        {
            handle_error(env, Error::InvalidArguments);
        }
        if record.quality_rating < 1 || record.quality_rating > 10 {
            handle_error(env, Error::InvalidArguments);
        }

        if Self::is_burned(env, record.asset_id) {
            handle_error(env, Error::AssetBurned);
        }
        if !Self::verify_asset_exists(env, record.asset_id) {
            handle_error(env, Error::AssetNotFound);
        }
    }

    fn append_record(env: &Env, record: &MaintenanceRecord) {
        let mut history = env
            .storage()
            .persistent()
            .get::<_, Vec<MaintenanceRecord>>(&DataKey::MaintenanceHistory(record.asset_id))
            .unwrap_or(Vec::new(env));
        history.push_back(record.clone());
        env.storage()
            .persistent()
            .set(&DataKey::MaintenanceHistory(record.asset_id), &history);
        ttl::extend_persistent(env, &DataKey::MaintenanceHistory(record.asset_id));

        let mut stats = env
            .storage()
            .persistent()
            .get::<_, AssetStats>(&DataKey::AssetStats(record.asset_id))
            .unwrap_or(AssetStats {
                total_cost: 0,
                total_downtime_hours: 0,
                service_count: 0,
                health_score: 100,
            });

        stats.total_cost += record.total_cost;
        stats.total_downtime_hours += record.duration_hours as u64;
        stats.service_count += 1;
        stats.health_score = Self::calculate_health_score(env, record.asset_id);

        env.storage()
            .persistent()
            .set(&DataKey::AssetStats(record.asset_id), &stats);
        ttl::extend_persistent(env, &DataKey::AssetStats(record.asset_id));
    }

    /// Adds several maintenance records in a single invocation.
    ///
    /// Each record is validated and stored exactly as if it had been submitted
    /// through [`Self::add_maintenance_record`]; the call is atomic, so if any
    /// record is invalid the whole invocation reverts and none are persisted.
    /// An empty batch is rejected rather than accepted as a silent no-op.
    pub fn add_maintenance_records_batch(env: Env, records: Vec<MaintenanceRecord>) {
        Self::require_not_paused(&env);
        if records.is_empty() {
            handle_error(&env, Error::InvalidArguments);
        }
        if records.len() > MAX_BATCH_SIZE {
            handle_error(&env, Error::BatchTooLarge);
        }

        let mut authorized_providers: Vec<Address> = Vec::new(&env);
        for record in records.iter() {
            if !authorized_providers.contains(&record.provider) {
                record.provider.require_auth();
                authorized_providers.push_back(record.provider.clone());
            }
            Self::append_authorized_record(&env, &record);
            events::maintenance_recorded(&env, &record);
        }
    }

    /// Voids record `index` without rewriting or removing it. Authorized by the admin.
    pub fn void_maintenance_record(env: Env, asset_id: u64, index: u32, reason: String) {
        Self::require_not_paused(&env);
        let admin = Self::load_admin(&env);
        admin.require_auth();

        let history = Self::history(&env, asset_id);
        let record = history
            .get(index)
            .unwrap_or_else(|| handle_error(&env, Error::RecordNotFound));
        if reason.is_empty() {
            handle_error(&env, Error::InvalidArguments);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::RecordAnnotation(asset_id, index))
        {
            handle_error(&env, Error::RecordAlreadyResolved);
        }

        let annotation = RecordAnnotation {
            status: RecordStatus::Void,
            reason: reason.clone(),
            actor: admin.clone(),
            timestamp: env.ledger().timestamp(),
            correction_index: None,
        };
        Self::store_annotation(&env, asset_id, index, &annotation);

        events::maintenance_record_voided(&env, asset_id, index, record.record_id, &admin, &reason);
    }

    /// Appends a corrected record for `index` without rewriting the original. Authorized by the admin.
    pub fn amend_maintenance_record(
        env: Env,
        asset_id: u64,
        index: u32,
        correction: MaintenanceRecord,
        reason: String,
    ) {
        Self::require_not_paused(&env);
        let admin = Self::load_admin(&env);
        admin.require_auth();

        let history = Self::history(&env, asset_id);
        let original = history
            .get(index)
            .unwrap_or_else(|| handle_error(&env, Error::RecordNotFound));
        if correction.asset_id != asset_id
            || correction.record_id != original.record_id
            || correction.provider != original.provider
            || reason.is_empty()
        {
            handle_error(&env, Error::InvalidArguments);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::RecordAnnotation(asset_id, index))
        {
            handle_error(&env, Error::RecordAlreadyResolved);
        }

        Self::validate_record(&env, &correction);
        Self::append_record(&env, &correction);
        let correction_index = Self::history(&env, asset_id).len() - 1;

        let annotation = RecordAnnotation {
            status: RecordStatus::Amended,
            reason: reason.clone(),
            actor: admin.clone(),
            timestamp: env.ledger().timestamp(),
            correction_index: Some(correction_index),
        };
        Self::store_annotation(&env, asset_id, index, &annotation);

        events::maintenance_record_amended(
            &env,
            asset_id,
            index,
            original.record_id,
            correction_index,
            &admin,
            &reason,
        );
    }

    /// The annotation attached to record `index`, if any. Read-only.
    pub fn get_record_annotation(env: Env, asset_id: u64, index: u32) -> Option<RecordAnnotation> {
        ttl::extend_persistent(&env, &DataKey::RecordAnnotation(asset_id, index));
        env.storage()
            .persistent()
            .get(&DataKey::RecordAnnotation(asset_id, index))
    }

    /// Whether record `index` was voided. Read-only.
    pub fn is_record_void(env: Env, asset_id: u64, index: u32) -> bool {
        Self::get_record_annotation(env, asset_id, index)
            .map(|annotation| annotation.status == RecordStatus::Void)
            .unwrap_or(false)
    }

    /// The indices of every record that carries an annotation, oldest first. Read-only.
    pub fn get_annotated_record_indices(env: Env, asset_id: u64) -> Vec<u32> {
        ttl::extend_persistent(&env, &DataKey::AnnotatedIndices(asset_id));
        env.storage()
            .persistent()
            .get(&DataKey::AnnotatedIndices(asset_id))
            .unwrap_or(Vec::new(&env))
    }

    /// The asset's maintenance records, oldest first. Extends the history's TTL. Read-only.
    pub fn get_maintenance_history(env: Env, asset_id: u64) -> Vec<MaintenanceRecord> {
        // Extend on read too. An asset that is only ever queried and never
        // serviced again would otherwise be archived despite still being
        // referenced as audit evidence.
        ttl::extend_persistent(&env, &DataKey::MaintenanceHistory(asset_id));
        env.storage()
            .persistent()
            .get(&DataKey::MaintenanceHistory(asset_id))
            .unwrap_or(Vec::new(&env))
    }

    /// A page of the asset's maintenance history, oldest first: the records
    /// at `[start, start + limit)`, with `limit` capped at [`MAX_PAGE_SIZE`].
    /// A `start` past the end returns an empty page. Prefer this to
    /// [`Self::get_maintenance_history`], which returns the whole (unbounded)
    /// history. Read-only.
    pub fn get_maintenance_history_page(
        env: Env,
        asset_id: u64,
        start: u32,
        limit: u32,
    ) -> Vec<MaintenanceRecord> {
        ttl::extend_persistent(&env, &DataKey::MaintenanceHistory(asset_id));
        let history: Vec<MaintenanceRecord> = env
            .storage()
            .persistent()
            .get(&DataKey::MaintenanceHistory(asset_id))
            .unwrap_or(Vec::new(&env));
        page_of(&history, start, limit)
    }

    /// The number of maintenance records stored for the asset, so a caller
    /// knows how many pages [`Self::get_maintenance_history_page`] has. Read-only.
    pub fn get_maintenance_history_count(env: Env, asset_id: u64) -> u32 {
        ttl::extend_persistent(&env, &DataKey::MaintenanceHistory(asset_id));
        env.storage()
            .persistent()
            .get::<_, Vec<MaintenanceRecord>>(&DataKey::MaintenanceHistory(asset_id))
            .map(|history| history.len())
            .unwrap_or(0)
    }

    /// Creates a recurring maintenance schedule for an asset.
    ///
    /// Auth: `owner` must authorize. Traps if the schedule's frequency is not positive. Emits `maintenance_scheduled`.
    pub fn schedule_maintenance(env: Env, owner: Address, schedule: ScheduledMaintenance) {
        Self::require_not_paused(&env);
        owner.require_auth();
        // Guard: the caller-supplied `owner` must match the stored admin. Without a
        // lightweight owner lookup from the registry contract, any address could pass
        // itself as `owner` and satisfy the auth. Using the admin as the gatekeeper
        // is the minimal safe contract until the registry integration lands.
        let admin = Self::load_admin(&env);
        if owner != admin {
            handle_error(&env, Error::Unauthorized);
        }
        Self::store_schedule(&env, &schedule);
        events::maintenance_scheduled(&env, &schedule);
    }

    /// Replaces an existing maintenance schedule.
    ///
    /// Auth: `owner` must authorize. Traps if no schedule exists or the frequency is not positive. Emits `maintenance_schedule_updated`.
    pub fn update_maintenance_schedule(env: Env, owner: Address, schedule: ScheduledMaintenance) {
        Self::require_not_paused(&env);
        owner.require_auth();
        let admin = Self::load_admin(&env);
        if owner != admin {
            handle_error(&env, Error::Unauthorized);
        }

        // Update existing schedule
        if !env
            .storage()
            .persistent()
            .has(&DataKey::MaintenanceSchedule(schedule.asset_id))
        {
            handle_error(&env, Error::ScheduleNotFound);
        }

        Self::store_schedule(&env, &schedule);
        events::maintenance_schedule_updated(&env, &schedule);
    }

    /// Validates and persists a schedule without emitting an event, so that
    /// the create and update entrypoints each emit their own.
    fn store_schedule(env: &Env, schedule: &ScheduledMaintenance) {
        if schedule.frequency_days == 0 {
            handle_error(env, Error::InvalidArguments);
        }
        if Self::is_burned(env, schedule.asset_id) {
            handle_error(env, Error::AssetBurned);
        }
        if !Self::verify_asset_exists(env, schedule.asset_id) {
            handle_error(env, Error::AssetNotFound);
        }

        env.storage()
            .persistent()
            .set(&DataKey::MaintenanceSchedule(schedule.asset_id), schedule);
        ttl::extend_persistent(env, &DataKey::MaintenanceSchedule(schedule.asset_id));
    }

    /// Cancels a scheduled maintenance and removes the stored schedule.
    ///
    /// Authorized by the passed `owner` (mirroring [`Self::schedule_maintenance`]),
    /// which must authenticate. Fails if no schedule exists for the asset, so a
    /// cancellation of a schedule that was never created cannot masquerade as a
    /// successful removal. Unlike completing a service, cancelling leaves no
    /// record in the append-only history — it is a schedule mutation, not audit
    /// evidence — and it is surfaced off-chain through the
    /// [`events::MaintenanceScheduleCancelled`] event.
    pub fn cancel_scheduled_maintenance(env: Env, owner: Address, asset_id: u64) {
        Self::require_not_paused(&env);
        owner.require_auth();
        let admin = Self::load_admin(&env);
        if owner != admin {
            handle_error(&env, Error::Unauthorized);
        }

        if !env
            .storage()
            .persistent()
            .has(&DataKey::MaintenanceSchedule(asset_id))
        {
            handle_error(&env, Error::ScheduleNotFound);
        }

        env.storage()
            .persistent()
            .remove(&DataKey::MaintenanceSchedule(asset_id));

        events::maintenance_schedule_cancelled(&env, asset_id);
    }

    /// The asset's scheduled maintenance, or `None` if there is none. Read-only.
    pub fn get_upcoming_maintenance(env: Env, asset_id: u64) -> Option<ScheduledMaintenance> {
        ttl::extend_persistent(&env, &DataKey::MaintenanceSchedule(asset_id));
        env.storage()
            .persistent()
            .get(&DataKey::MaintenanceSchedule(asset_id))
    }

    /// Completes the scheduled service for `asset_id` by recording `record` and advancing the schedule. Emits `maintenance_completed`; see [`Self::add_maintenance_record`] for the checks applied to `record`.
    pub fn complete_scheduled_maintenance(env: Env, asset_id: u64, record: MaintenanceRecord) {
        Self::require_not_paused(&env);
        if asset_id != record.asset_id {
            handle_error(&env, Error::AssetIdMismatch);
        }
        // 1. Add record
        Self::add_maintenance_record(env.clone(), record.clone());

        // 2. Update schedule if auto-schedule is on
        if let Some(mut schedule) = env
            .storage()
            .persistent()
            .get::<_, ScheduledMaintenance>(&DataKey::MaintenanceSchedule(asset_id))
        {
            if schedule.auto_schedule {
                schedule.last_service_date = record.service_date;
                schedule.next_service_due =
                    record.service_date + (schedule.frequency_days as u64 * 86400);
                env.storage()
                    .persistent()
                    .set(&DataKey::MaintenanceSchedule(asset_id), &schedule);
            }
        }

        events::maintenance_completed(&env, asset_id, &record);
    }

    /// Stores warranty terms for an asset.
    ///
    /// Auth: the stored admin. Traps if the warranty dates are invalid. Emits `warranty_added`.
    pub fn add_warranty_information(env: Env, warranty: WarrantyInfo) {
        Self::require_not_paused(&env);
        Self::require_admin(&env);

        Self::store_warranty(&env, &warranty);
        events::warranty_added(&env, warranty.asset_id, warranty.end_date);
    }

    /// Replaces an asset's warranty terms.
    ///
    /// Auth: the stored admin. Traps if no warranty exists or the dates are invalid. Emits `warranty_updated`.
    pub fn update_warranty_information(env: Env, warranty: WarrantyInfo) {
        Self::require_not_paused(&env);
        Self::require_admin(&env);

        if !env
            .storage()
            .persistent()
            .has(&DataKey::Warranty(warranty.asset_id))
        {
            handle_error(&env, Error::WarrantyNotFound);
        }

        // Use store_warranty_update to preserve claim_count and status;
        // an update must not be able to reset claims or reopen a voided warranty.
        Self::store_warranty_update(&env, &warranty);
        events::warranty_updated(&env, warranty.asset_id, warranty.end_date);
    }

    /// Validates and persists warranty terms without emitting an event, so
    /// that the add and update entrypoints each emit their own.
    fn store_warranty(env: &Env, warranty: &WarrantyInfo) {
        if warranty.end_date <= warranty.start_date {
            handle_error(env, Error::InvalidArguments);
        }
        env.storage()
            .persistent()
            .set(&DataKey::Warranty(warranty.asset_id), warranty);
    }

    /// Like [`Self::store_warranty`] but preserves the stored `claim_count`
    /// and `status`, so an update cannot reset or reopen a warranty.
    fn store_warranty_update(env: &Env, warranty: &WarrantyInfo) {
        if warranty.end_date <= warranty.start_date {
            handle_error(env, Error::InvalidArguments);
        }
        // Preserve the fields that callers must not be able to reset.
        let mut to_store = warranty.clone();
        if let Some(existing) = env
            .storage()
            .persistent()
            .get::<_, WarrantyInfo>(&DataKey::Warranty(warranty.asset_id))
        {
            to_store.claim_count = existing.claim_count;
            to_store.status = existing.status;
        }
        env.storage()
            .persistent()
            .set(&DataKey::Warranty(warranty.asset_id), &to_store);
    }

    /// The provider's profile, or `None` if it is not registered. Read-only.
    pub fn get_provider_details(env: Env, provider_address: Address) -> Option<ProviderProfile> {
        env.storage()
            .persistent()
            .get(&DataKey::Provider(provider_address))
    }

    /// The asset's warranty, or `None`. Read-only.
    pub fn get_warranty(env: Env, asset_id: u64) -> Option<WarrantyInfo> {
        env.storage().persistent().get(&DataKey::Warranty(asset_id))
    }

    /// Files a claim of `claim_amount` against the asset's warranty.
    ///
    /// Auth: the stored admin. Traps with `WarrantyNotFound` if there is no warranty, and if the amount is not positive, the warranty is inactive or expired, or the maximum number of claims was reached. Emits `warranty_claim_filed`.
    pub fn file_warranty_claim(env: Env, asset_id: u64, claim_amount: i128) {
        Self::require_not_paused(&env);
        Self::require_admin(&env);

        if claim_amount <= 0 {
            handle_error(&env, Error::InvalidArguments);
        }

        let mut warranty: WarrantyInfo = env
            .storage()
            .persistent()
            .get(&DataKey::Warranty(asset_id))
            .unwrap_or_else(|| handle_error(&env, Error::WarrantyNotFound));

        if warranty.status != WarrantyStatus::Active {
            handle_error(&env, Error::WarrantyNotActive);
        }
        if env.ledger().timestamp() > warranty.end_date {
            handle_error(&env, Error::WarrantyExpired);
        }
        if warranty.claim_count >= warranty.max_claims {
            handle_error(&env, Error::MaxClaimsReached);
        }

        warranty.claim_count += 1;
        env.storage()
            .persistent()
            .set(&DataKey::Warranty(asset_id), &warranty);

        events::warranty_claim_filed(&env, asset_id, claim_amount);
    }

    /// Creates a maintenance alert for an asset.
    ///
    /// Auth: the stored admin. Emits `alert_created`.
    pub fn create_maintenance_alert(env: Env, alert: MaintenanceAlert) {
        Self::require_not_paused(&env);
        Self::require_admin(&env);

        let mut alerts = env
            .storage()
            .persistent()
            .get::<_, Vec<MaintenanceAlert>>(&DataKey::Alerts(alert.asset_id))
            .unwrap_or(Vec::new(&env));
        alerts.push_back(alert.clone());
        env.storage()
            .persistent()
            .set(&DataKey::Alerts(alert.asset_id), &alerts);

        events::alert_created(&env, &alert);
    }

    /// Marks the alert at `alert_index` as acknowledged by `by`.
    ///
    /// Auth: `by` must authorize. Traps with `NotFound` / `AlertIndexOutOfBounds` for an unknown asset or index. Emits `alert_acknowledged`.
    pub fn acknowledge_maintenance_alert(env: Env, asset_id: u64, alert_index: u32, by: Address) {
        Self::require_not_paused(&env);
        by.require_auth();
        // Only the admin or a registered active provider may acknowledge an alert.
        let admin = Self::load_admin(&env);
        let is_admin = by == admin;
        let is_active_provider = env
            .storage()
            .persistent()
            .get::<_, ProviderProfile>(&DataKey::Provider(by.clone()))
            .map(|p| p.is_active)
            .unwrap_or(false);
        if !is_admin && !is_active_provider {
            handle_error(&env, Error::Unauthorized);
        }
        let mut alerts: Vec<MaintenanceAlert> = env
            .storage()
            .persistent()
            .get(&DataKey::Alerts(asset_id))
            .unwrap_or_else(|| handle_error(&env, Error::NotFound));

        if alert_index >= alerts.len() {
            handle_error(&env, Error::AlertIndexOutOfBounds);
        }

        let mut alert = alerts
            .get(alert_index)
            .unwrap_or_else(|| handle_error(&env, Error::AlertIndexOutOfBounds));
        alert.acknowledged = true;
        alert.acknowledged_by = by.clone();
        alerts.set(alert_index, alert);
        env.storage()
            .persistent()
            .set(&DataKey::Alerts(asset_id), &alerts);

        events::alert_acknowledged(&env, asset_id, alert_index, &by);
    }

    /// All alerts for an asset. Read-only.
    pub fn get_alerts(env: Env, asset_id: u64) -> Vec<MaintenanceAlert> {
        env.storage()
            .persistent()
            .get(&DataKey::Alerts(asset_id))
            .unwrap_or(Vec::new(&env))
    }

    /// A page of the asset's alerts: the alerts at `[start, start + limit)`,
    /// with `limit` capped at [`MAX_PAGE_SIZE`]. A `start` past the end returns
    /// an empty page. Prefer this to [`Self::get_alerts`], which returns every
    /// alert. Read-only.
    pub fn get_alerts_page(
        env: Env,
        asset_id: u64,
        start: u32,
        limit: u32,
    ) -> Vec<MaintenanceAlert> {
        let alerts: Vec<MaintenanceAlert> = env
            .storage()
            .persistent()
            .get(&DataKey::Alerts(asset_id))
            .unwrap_or(Vec::new(&env));
        page_of(&alerts, start, limit)
    }

    /// The number of alerts stored for the asset. Read-only.
    pub fn get_alerts_count(env: Env, asset_id: u64) -> u32 {
        env.storage()
            .persistent()
            .get::<_, Vec<MaintenanceAlert>>(&DataKey::Alerts(asset_id))
            .map(|alerts| alerts.len())
            .unwrap_or(0)
    }

    /// The total cost of all recorded maintenance for the asset (0 if none). Read-only.
    pub fn calculate_total_maintenance_cost(env: Env, asset_id: u64) -> i128 {
        let stats = Self::get_asset_stats(env, asset_id);
        stats.total_cost
    }

    /// The total recorded downtime in hours for the asset (0 if none). Read-only.
    pub fn calculate_asset_downtime(env: Env, asset_id: u64) -> u64 {
        let stats = Self::get_asset_stats(env, asset_id);
        stats.total_downtime_hours
    }

    /// The asset's health score on a 1-100 scale (100 when nothing is recorded). Read-only.
    pub fn get_asset_health_score(env: Env, asset_id: u64) -> u32 {
        let stats = Self::get_asset_stats(env, asset_id);
        stats.health_score
    }

    /// The asset's rollup: total cost, downtime, service count and health score. Read-only.
    pub fn get_asset_stats(env: Env, asset_id: u64) -> AssetStats {
        env.storage()
            .persistent()
            .get(&DataKey::AssetStats(asset_id))
            .unwrap_or(AssetStats {
                total_cost: 0,
                total_downtime_hours: 0,
                service_count: 0,
                health_score: 100,
            })
    }

    /// Whether the asset's total maintenance cost exceeds `threshold`. Read-only.
    pub fn is_maintenance_cost_excessive(env: Env, asset_id: u64, threshold: i128) -> bool {
        let stats = Self::get_asset_stats(env, asset_id);
        stats.total_cost > threshold
    }

    /// Whether the asset's scheduled maintenance is past due. Read-only.
    pub fn get_overdue_maintenance(env: Env, asset_id: u64) -> bool {
        if let Some(schedule) = env
            .storage()
            .persistent()
            .get::<_, ScheduledMaintenance>(&DataKey::MaintenanceSchedule(asset_id))
        {
            return env.ledger().timestamp() > schedule.next_service_due;
        }
        false
    }

    fn calculate_health_score(env: &Env, asset_id: u64) -> u32 {
        let history = env
            .storage()
            .persistent()
            .get::<_, Vec<MaintenanceRecord>>(&DataKey::MaintenanceHistory(asset_id))
            .unwrap_or(Vec::new(env));

        if history.is_empty() {
            return 100;
        }

        let mut total_quality = 0;
        let mut improvement_score = 0;
        let mut preventive_count = 0;

        for record in history.iter() {
            total_quality += record.quality_rating;
            if record.condition_after > record.condition_before {
                improvement_score += 5;
            }
            if let MaintenanceType::Preventive = record.maintenance_type {
                preventive_count += 1;
            }
        }

        let avg_quality = (total_quality * 10) / history.len(); // Scale to 100
        let preventive_ratio = (preventive_count * 100) / history.len();

        // Weighted Score: 40% Quality, 30% Preventive Ratio, 30% Improvement/Condition
        let mut score = (avg_quality * 4 / 10) + (preventive_ratio * 3 / 10) + (improvement_score);

        // Penalty for overdue
        if let Some(schedule) = env
            .storage()
            .persistent()
            .get::<_, ScheduledMaintenance>(&DataKey::MaintenanceSchedule(asset_id))
        {
            if env.ledger().timestamp() > schedule.next_service_due {
                let days_overdue = (env.ledger().timestamp() - schedule.next_service_due) / 86400;
                let penalty = (days_overdue as u32 * 2).min(30);
                score = score.saturating_sub(penalty);
            }
        }

        score.clamp(0, 100)
    }

    fn history(env: &Env, asset_id: u64) -> Vec<MaintenanceRecord> {
        env.storage()
            .persistent()
            .get(&DataKey::MaintenanceHistory(asset_id))
            .unwrap_or(Vec::new(env))
    }

    fn is_burned(env: &Env, asset_id: u64) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::BurnedAsset(asset_id))
            .unwrap_or(false)
    }

    fn store_annotation(env: &Env, asset_id: u64, index: u32, annotation: &RecordAnnotation) {
        env.storage()
            .persistent()
            .set(&DataKey::RecordAnnotation(asset_id, index), annotation);
        ttl::extend_persistent(env, &DataKey::RecordAnnotation(asset_id, index));

        let mut indices: Vec<u32> = env
            .storage()
            .persistent()
            .get(&DataKey::AnnotatedIndices(asset_id))
            .unwrap_or(Vec::new(env));
        indices.push_back(index);
        env.storage()
            .persistent()
            .set(&DataKey::AnnotatedIndices(asset_id), &indices);
        ttl::extend_persistent(env, &DataKey::AnnotatedIndices(asset_id));
    }

    fn verify_asset_exists(env: &Env, asset_id: u64) -> bool {
        !Self::is_burned(env, asset_id)
    }
}
