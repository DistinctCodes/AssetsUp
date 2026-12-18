use soroban_sdk::{contracttype, Address, BytesN, String, Vec};

use crate::types::{AssetStatus, CustomAttribute};

/// Canonical 32-byte asset identifier (typically derived from registration hash).
pub type AssetId = BytesN<32>;

/// Ledger-observed timestamp in seconds.
pub type LedgerTimestamp = u64;

/// Storage keys for AssetUp contract state.
///
/// Keep existing variant discriminants stable so storage entries remain
/// backwards-compatible across upgrades.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// Primary asset record keyed by `AssetId`.
    Asset(AssetId),
    /// Index of assets currently attributed to an owner address.
    OwnerRegistry(Address),
    /// Monotonic counter used during asset registration.
    AssetCounter,
    /// Append-only, oldest-first list of ownership transfers for one asset.
    ///
    /// Reconciled against `Asset.owner` and `OwnerRegistry` by the
    /// ownership read-model consistency job.
    TransferHistory(AssetId),
}

/// Full on-chain representation of a registered asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Asset {
    pub id: AssetId,
    pub name: String,
    pub description: String,
    pub category: String,
    pub owner: Address,
    pub registration_timestamp: LedgerTimestamp,
    pub last_transfer_timestamp: LedgerTimestamp,
    pub status: AssetStatus,
    pub metadata_uri: String,
    /// Non-negative valuation in smallest asset/currency units; validate >= 0 on write.
    pub purchase_value: i128,
    pub custom_attributes: Vec<CustomAttribute>,
}

/// Compact projection of an [`Asset`] for list/summary reads.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetInfo {
    pub id: AssetId,
    pub name: String,
    pub category: String,
    pub owner: Address,
    pub status: AssetStatus,
}

/// One entry in an asset's on-chain transfer history.
///
/// Recorded on every successful [`crate::AssetUpContract::transfer_asset_ownership`]
/// call, oldest first, so integrators can reconstruct the chain of custody
/// without replaying events. `from` is the previous owner that authorized the
/// transfer and `to` is the new owner.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TransferRecord {
    pub from: Address,
    pub to: Address,
    pub timestamp: LedgerTimestamp,
}

// Note: Contract methods and storage TTL bumps are implemented in lib.rs.
