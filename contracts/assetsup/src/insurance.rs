#![allow(dead_code)]

use crate::audit;
use crate::Error;
use soroban_sdk::{contracttype, log, Address, BytesN, Env, String, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PolicyStatus {
    Active,
    Expired,
    Cancelled,
    Suspended,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ClaimStatus {
    Submitted,
    UnderReview,
    Approved,
    Rejected,
    Paid,
    Disputed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PolicyType {
    Liability,
    Property,
    Comprehensive,
    Custom,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ClaimType {
    Theft,
    Damage,
    Loss,
    Liability,
    Other,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct InsurancePolicy {
    pub policy_id: BytesN<32>,
    pub holder: Address,
    pub insurer: Address,
    pub asset_id: BytesN<32>,
    pub policy_type: PolicyType,
    pub coverage_amount: i128,
    pub deductible: i128,
    pub premium: i128,
    pub start_date: u64,
    pub end_date: u64,
    pub status: PolicyStatus,
    pub auto_renew: bool,
    pub last_payment: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct InsuranceClaim {
    pub claim_id: BytesN<32>,
    pub policy_id: BytesN<32>,
    pub asset_id: BytesN<32>,
    pub claimant: Address,
    pub claim_type: ClaimType,
    pub amount: i128,
    pub status: ClaimStatus,
    pub filed_at: u64,
    pub approved_amount: i128,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Policy(BytesN<32>),
    Claim(BytesN<32>),
    AssetPolicies(BytesN<32>),
    AssetClaims(BytesN<32>),
    /// Running total of approved amounts for a policy (cumulative, post-deductible).
    PolicyPaidOut(BytesN<32>),
}

/// Create a new insurance policy with date validation and asset indexing.
pub fn create_policy(env: Env, policy: InsurancePolicy) -> Result<(), Error> {
    if policy.coverage_amount <= 0
        || policy.deductible < 0
        || policy.deductible >= policy.coverage_amount
    {
        return Err(Error::InvalidPolicyTerms);
    }

    if policy.premium <= 0 {
        return Err(Error::InvalidPolicyTerms);
    }

    if policy.start_date >= policy.end_date {
        return Err(Error::InvalidPolicyTerms);
    }

    let current_time = env.ledger().timestamp();
    if policy.start_date < current_time {
        return Err(Error::InvalidPolicyTerms);
    }

    // The holder must consent so policies cannot be opened without their knowledge.
    policy.holder.require_auth();

    let key = DataKey::Policy(policy.policy_id.clone());
    let store = env.storage().persistent();

    if store.has(&key) {
        return Err(Error::PolicyAlreadyExists);
    }

    store.set(&key, &policy);

    let mut list: Vec<BytesN<32>> = store
        .get(&DataKey::AssetPolicies(policy.asset_id.clone()))
        .unwrap_or_else(|| Vec::new(&env));

    list.push_back(policy.policy_id.clone());
    store.set(&DataKey::AssetPolicies(policy.asset_id.clone()), &list);

    audit::append_audit_log(
        &env,
        &policy.asset_id,
        String::from_str(&env, "INSURANCE_POLICY_CREATED"),
        policy.insurer.clone(),
        String::from_str(&env, "Insurance policy created"),
    );

    log!(&env, "PolicyCreated: {:?}", policy.policy_id);
    Ok(())
}

/// Cancel a policy (authorized by holder or insurer).
pub fn cancel_policy(env: Env, policy_id: BytesN<32>, caller: Address) -> Result<(), Error> {
    caller.require_auth();

    let store = env.storage().persistent();
    let key = DataKey::Policy(policy_id.clone());

    let mut policy: InsurancePolicy = store.get(&key).ok_or(Error::PolicyNotFound)?;

    if caller != policy.holder && caller != policy.insurer {
        return Err(Error::Unauthorized);
    }

    if policy.status != PolicyStatus::Active && policy.status != PolicyStatus::Suspended {
        return Err(Error::InvalidPolicyStatus);
    }

    policy.status = PolicyStatus::Cancelled;
    store.set(&key, &policy);

    audit::append_audit_log(
        &env,
        &policy.asset_id,
        String::from_str(&env, "INSURANCE_POLICY_CANCELLED"),
        caller,
        String::from_str(&env, "Insurance policy cancelled"),
    );

    log!(&env, "PolicyCancelled: {:?}", policy_id);
    Ok(())
}

/// Suspend a policy (insurer only).
pub fn suspend_policy(env: Env, policy_id: BytesN<32>, insurer: Address) -> Result<(), Error> {
    insurer.require_auth();

    let store = env.storage().persistent();
    let key = DataKey::Policy(policy_id.clone());

    let mut policy: InsurancePolicy = store.get(&key).ok_or(Error::PolicyNotFound)?;

    if insurer != policy.insurer {
        return Err(Error::Unauthorized);
    }

    if policy.status != PolicyStatus::Active {
        return Err(Error::InvalidPolicyStatus);
    }

    policy.status = PolicyStatus::Suspended;
    store.set(&key, &policy);

    log!(&env, "PolicySuspended: {:?}", policy_id);
    Ok(())
}

/// Expire a policy (permissionless, requires `end_date < current timestamp`).
pub fn expire_policy(env: Env, policy_id: BytesN<32>) -> Result<(), Error> {
    let store = env.storage().persistent();
    let key = DataKey::Policy(policy_id.clone());

    let mut policy: InsurancePolicy = store.get(&key).ok_or(Error::PolicyNotFound)?;

    let current_time = env.ledger().timestamp();
    if policy.end_date >= current_time {
        return Err(Error::InvalidPolicyStatus);
    }

    if policy.status != PolicyStatus::Active && policy.status != PolicyStatus::Suspended {
        return Err(Error::InvalidPolicyStatus);
    }

    policy.status = PolicyStatus::Expired;
    store.set(&key, &policy);

    log!(&env, "PolicyExpired: {:?}", policy_id);
    Ok(())
}

/// Renew a policy (insurer only).
pub fn renew_policy(
    env: Env,
    policy_id: BytesN<32>,
    new_end_date: u64,
    new_premium: i128,
    insurer: Address,
) -> Result<(), Error> {
    insurer.require_auth();

    let store = env.storage().persistent();
    let key = DataKey::Policy(policy_id.clone());

    let mut policy: InsurancePolicy = store.get(&key).ok_or(Error::PolicyNotFound)?;

    if insurer != policy.insurer {
        return Err(Error::Unauthorized);
    }

    if policy.status != PolicyStatus::Active && policy.status != PolicyStatus::Expired {
        return Err(Error::InvalidPolicyStatus);
    }

    let current_time = env.ledger().timestamp();
    if new_end_date <= current_time || new_premium <= 0 {
        return Err(Error::InvalidPolicyTerms);
    }

    policy.end_date = new_end_date;
    policy.premium = new_premium;
    policy.status = PolicyStatus::Active;
    policy.last_payment = current_time;

    store.set(&key, &policy);

    audit::append_audit_log(
        &env,
        &policy.asset_id,
        String::from_str(&env, "INSURANCE_POLICY_RENEWED"),
        insurer,
        String::from_str(&env, "Insurance policy renewed"),
    );

    log!(&env, "PolicyRenewed: {:?}", policy_id);
    Ok(())
}

/// Get all policies for a specific asset.
pub fn get_asset_policies(env: Env, asset_id: BytesN<32>) -> Vec<BytesN<32>> {
    env.storage()
        .persistent()
        .get(&DataKey::AssetPolicies(asset_id))
        .unwrap_or_else(|| Vec::new(&env))
}

/// File a new insurance claim against an active policy.
pub fn file_insurance_claim(env: Env, claim: InsuranceClaim) -> Result<(), Error> {
    claim.claimant.require_auth();

    let store = env.storage().persistent();
    let policy_key = DataKey::Policy(claim.policy_id.clone());

    let policy: InsurancePolicy = store.get(&policy_key).ok_or(Error::PolicyNotFound)?;
    if policy.status != PolicyStatus::Active {
        return Err(Error::InvalidPolicyStatus);
    }

    if claim.claimant != policy.holder {
        return Err(Error::Unauthorized);
    }

    if claim.asset_id != policy.asset_id {
        return Err(Error::InvalidClaimAmount);
    }

    let now = env.ledger().timestamp();
    if now < policy.start_date || now > policy.end_date {
        return Err(Error::InvalidPolicyStatus);
    }

    if claim.amount <= 0 {
        return Err(Error::InvalidClaimAmount);
    }

    let claim_key = DataKey::Claim(claim.claim_id.clone());
    if store.has(&claim_key) {
        return Err(Error::ClaimAlreadyExists);
    }

    if claim.status != ClaimStatus::Submitted {
        return Err(Error::InvalidClaimStatus);
    }

    store.set(&claim_key, &claim);

    let mut asset_claims: Vec<BytesN<32>> = store
        .get(&DataKey::AssetClaims(claim.asset_id.clone()))
        .unwrap_or_else(|| Vec::new(&env));
    asset_claims.push_back(claim.claim_id.clone());
    store.set(&DataKey::AssetClaims(claim.asset_id.clone()), &asset_claims);

    log!(&env, "ClaimFiled: {:?}", claim.claim_id);
    Ok(())
}

/// Move a claim from Submitted to UnderReview status.
pub fn mark_insurance_claim_under_review(
    env: Env,
    claim_id: BytesN<32>,
    insurer: Address,
) -> Result<(), Error> {
    insurer.require_auth();

    let store = env.storage().persistent();
    let claim_key = DataKey::Claim(claim_id.clone());

    let mut claim: InsuranceClaim = store.get(&claim_key).ok_or(Error::ClaimNotFound)?;

    let policy: InsurancePolicy = store
        .get(&DataKey::Policy(claim.policy_id.clone()))
        .ok_or(Error::PolicyNotFound)?;
    if insurer != policy.insurer {
        return Err(Error::Unauthorized);
    }

    if claim.status != ClaimStatus::Submitted {
        return Err(Error::InvalidClaimStatus);
    }

    claim.status = ClaimStatus::UnderReview;
    store.set(&claim_key, &claim);

    log!(&env, "ClaimUnderReview: {:?}", claim_id);
    Ok(())
}

/// Approve a claim and set the post-deductible, cap-bounded approved amount.
pub fn approve_insurance_claim(
    env: Env,
    claim_id: BytesN<32>,
    insurer: Address,
    approved_amount: i128,
) -> Result<(), Error> {
    insurer.require_auth();

    let store = env.storage().persistent();
    let claim_key = DataKey::Claim(claim_id.clone());

    let mut claim: InsuranceClaim = store.get(&claim_key).ok_or(Error::ClaimNotFound)?;

    let policy: InsurancePolicy = store
        .get(&DataKey::Policy(claim.policy_id.clone()))
        .ok_or(Error::PolicyNotFound)?;
    if insurer != policy.insurer {
        return Err(Error::Unauthorized);
    }

    if claim.status != ClaimStatus::UnderReview {
        return Err(Error::InvalidClaimStatus);
    }

    if approved_amount <= 0 {
        return Err(Error::InvalidClaimAmount);
    }

    let after_deductible = if approved_amount > policy.deductible {
        approved_amount
            .checked_sub(policy.deductible)
            .ok_or(Error::MathUnderflow)?
    } else {
        0
    };

    let paid_key = DataKey::PolicyPaidOut(claim.policy_id.clone());
    let already_paid: i128 = store.get(&paid_key).unwrap_or(0);
    let remaining = policy.coverage_amount.saturating_sub(already_paid);
    let net_approved = after_deductible.min(remaining);

    if net_approved <= 0 {
        return Err(Error::InvalidClaimAmount);
    }

    let next_paid = already_paid
        .checked_add(net_approved)
        .ok_or(Error::MathOverflow)?;

    claim.status = ClaimStatus::Approved;
    claim.approved_amount = net_approved;
    store.set(&claim_key, &claim);
    store.set(&paid_key, &next_paid);

    log!(&env, "ClaimApproved: {:?}", claim_id);
    Ok(())
}

/// Reject a claim (only Submitted or UnderReview claims can be rejected).
pub fn reject_insurance_claim(
    env: Env,
    claim_id: BytesN<32>,
    insurer: Address,
) -> Result<(), Error> {
    insurer.require_auth();

    let store = env.storage().persistent();
    let claim_key = DataKey::Claim(claim_id.clone());

    let mut claim: InsuranceClaim = store.get(&claim_key).ok_or(Error::ClaimNotFound)?;

    let policy: InsurancePolicy = store
        .get(&DataKey::Policy(claim.policy_id.clone()))
        .ok_or(Error::PolicyNotFound)?;
    if insurer != policy.insurer {
        return Err(Error::Unauthorized);
    }

    if claim.status != ClaimStatus::Submitted && claim.status != ClaimStatus::UnderReview {
        return Err(Error::InvalidClaimStatus);
    }

    claim.status = ClaimStatus::Rejected;
    store.set(&claim_key, &claim);

    log!(&env, "ClaimRejected: {:?}", claim_id);
    Ok(())
}

/// Allow claimant to dispute a rejected claim.
pub fn dispute_insurance_claim(
    env: Env,
    claim_id: BytesN<32>,
    claimant: Address,
) -> Result<(), Error> {
    claimant.require_auth();

    let store = env.storage().persistent();
    let claim_key = DataKey::Claim(claim_id.clone());

    let mut claim: InsuranceClaim = store.get(&claim_key).ok_or(Error::ClaimNotFound)?;

    if claimant != claim.claimant {
        return Err(Error::Unauthorized);
    }

    if claim.status != ClaimStatus::Rejected {
        return Err(Error::InvalidClaimStatus);
    }

    claim.status = ClaimStatus::Disputed;
    store.set(&claim_key, &claim);

    log!(&env, "ClaimDisputed: {:?}", claim_id);
    Ok(())
}

/// Mark an approved claim as paid.
pub fn pay_insurance_claim(env: Env, claim_id: BytesN<32>, insurer: Address) -> Result<(), Error> {
    insurer.require_auth();

    let store = env.storage().persistent();
    let claim_key = DataKey::Claim(claim_id.clone());

    let mut claim: InsuranceClaim = store.get(&claim_key).ok_or(Error::ClaimNotFound)?;

    let policy: InsurancePolicy = store
        .get(&DataKey::Policy(claim.policy_id.clone()))
        .ok_or(Error::PolicyNotFound)?;
    if insurer != policy.insurer {
        return Err(Error::Unauthorized);
    }

    if claim.status != ClaimStatus::Approved {
        return Err(Error::InvalidClaimStatus);
    }

    claim.status = ClaimStatus::Paid;
    store.set(&claim_key, &claim);

    log!(&env, "ClaimPaid: {:?}", claim_id);
    Ok(())
}

/// Get a specific insurance claim by ID.
pub fn get_insurance_claim(env: Env, claim_id: BytesN<32>) -> Option<InsuranceClaim> {
    env.storage().persistent().get(&DataKey::Claim(claim_id))
}

/// Get all claims for a specific asset.
pub fn get_asset_insurance_claims(env: Env, asset_id: BytesN<32>) -> Vec<BytesN<32>> {
    env.storage()
        .persistent()
        .get(&DataKey::AssetClaims(asset_id))
        .unwrap_or_else(|| Vec::new(&env))
}

pub fn get_policy(env: Env, policy_id: BytesN<32>) -> Option<InsurancePolicy> {
    env.storage().persistent().get(&DataKey::Policy(policy_id))
}

/// Pre-expiry reminder window in seconds (7 days).
pub const POLICY_EXPIRY_REMINDER_WINDOW_SECONDS: u64 = 7 * 24 * 60 * 60;

/// Loads an active policy that is currently inside its pre-expiry reminder
/// window, or fails with `ExpiryReminderNotDue` (or `PolicyNotFound`).
fn policy_awaiting_reminder(env: &Env, policy_id: &BytesN<32>) -> Result<InsurancePolicy, Error> {
    let policy: InsurancePolicy = env
        .storage()
        .persistent()
        .get(&DataKey::Policy(policy_id.clone()))
        .ok_or(Error::PolicyNotFound)?;

    if policy.status != PolicyStatus::Active {
        return Err(Error::ExpiryReminderNotDue);
    }

    let now = env.ledger().timestamp();
    if now.saturating_add(POLICY_EXPIRY_REMINDER_WINDOW_SECONDS) < policy.end_date {
        return Err(Error::ExpiryReminderNotDue);
    }

    if now >= policy.end_date {
        return Err(Error::ExpiryReminderNotDue);
    }

    Ok(policy)
}

/// Whether an active policy is inside its pre-expiry reminder window.
pub fn is_expiry_reminder_due(env: &Env, policy_id: &BytesN<32>) -> bool {
    policy_awaiting_reminder(env, policy_id).is_ok()
}

/// Emit an on-chain expiry reminder for a policy nearing its `end_date`.
pub fn emit_expiry_reminder(env: Env, policy_id: BytesN<32>) -> Result<(), Error> {
    let policy = policy_awaiting_reminder(&env, &policy_id)?;

    crate::events::insurance_policy_expiry_reminder(
        &env,
        &policy.policy_id,
        &policy.asset_id,
        policy.end_date,
    );

    log!(&env, "PolicyExpiryReminder: {:?}", policy_id);
    Ok(())
}