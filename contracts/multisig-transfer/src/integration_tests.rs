//! Cross-contract integration tests ([SC-51]).
//!
//! Every other test in this workspace exercises one contract in isolation. The
//! seams between them were untested — and untested seams is exactly why
//! `registry.rs` shipped as a set of placeholders that reported success without
//! doing anything. `transfer_owner` returned `Ok(())` having moved nothing, so
//! a per-crate test of `execute_transfer` passed while the asset never changed
//! hands.
//!
//! These register the **real** `assetsup` registry alongside this contract in a
//! single `Env`, so a call that claims to move ownership has to actually move
//! it in the other contract's storage.
//!
//! ## Adding a case
//!
//! [`Fixture::new`] wires both contracts together and returns the clients. The
//! registry is initialized with the multisig contract as an authorized
//! registrar, and assets governed by the workflow are registered **owned by the
//! multisig contract's address** — see `registry.rs` for why that ownership
//! model is required.
#![cfg(test)]

extern crate std;

use assetsup::{AssetUpContract, AssetUpContractClient};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, BytesN, Env, String, Vec};

use crate::errors::MultiSigError;
use crate::types::{ApprovalRule, RequestStatus};
use crate::{MultiSigTransferContract, MultiSigTransferContractClient};

struct Fixture<'a> {
    env: Env,
    registry: AssetUpContractClient<'a>,
    multisig: MultiSigTransferContractClient<'a>,
    /// The multisig contract's own address; governed assets are owned by it.
    multisig_address: Address,
    admin: Address,
    approvers: Vec<Address>,
}

const CATEGORY_SEED: u8 = 42;

impl<'a> Fixture<'a> {
    fn new(env: &'a Env, required_approvals: u32, approver_count: u32) -> Fixture<'a> {
        let admin = Address::generate(env);

        let registry_id = env.register(AssetUpContract, ());
        let registry = AssetUpContractClient::new(env, &registry_id);

        let multisig_id = env.register(MultiSigTransferContract, ());
        let multisig = MultiSigTransferContractClient::new(env, &multisig_id);

        env.mock_all_auths();

        registry.initialize(&admin);
        multisig.initialize(&admin, &registry_id);

        // The multisig contract must be able to register and move assets in
        // the registry.
        registry.add_authorized_registrar(&multisig_id);

        let mut approvers = Vec::new(env);
        for _ in 0..approver_count {
            approvers.push_back(Address::generate(env));
        }

        multisig.configure_approval_rule(
            &admin,
            &ApprovalRule {
                category: category(env),
                required_approvals,
                approvers: approvers.clone(),
                approval_timeout_secs: 86_400,
                auto_approve: false,
                priority: 1,
            },
        );

        Fixture {
            env: env.clone(),
            registry,
            multisig,
            multisig_address: multisig_id,
            admin,
            approvers,
        }
    }

    /// Registers an asset in the registry owned by the multisig contract.
    fn register_governed_asset(&self, seed: u8) -> BytesN<32> {
        let id = BytesN::from_array(&self.env, &[seed; 32]);
        self.registry.register_asset(
            &asset(&self.env, &self.multisig_address, id.clone()),
            &self.admin,
        );
        id
    }

    fn request_transfer(&self, asset_id: &BytesN<32>, to: &Address) -> u64 {
        self.multisig.create_transfer_request(
            &self.multisig_address,
            asset_id,
            &category(&self.env),
            to,
            &BytesN::from_array(&self.env, &[0u8; 32]),
            &(self.env.ledger().timestamp() + 100_000),
            &None,
        )
    }
}

fn category(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[CATEGORY_SEED; 32])
}

fn asset(env: &Env, owner: &Address, id: BytesN<32>) -> assetsup::asset::Asset {
    let timestamp = env.ledger().timestamp();
    assetsup::asset::Asset {
        id,
        name: String::from_str(env, "High-value asset"),
        description: String::from_str(env, "Governed by multisig approval"),
        category: String::from_str(env, "Machinery"),
        owner: owner.clone(),
        registration_timestamp: timestamp,
        last_transfer_timestamp: timestamp,
        status: assetsup::AssetStatus::Active,
        metadata_uri: String::from_str(env, "ipfs://asset"),
        purchase_value: 500_000,
        custom_attributes: Vec::new(env),
    }
}

// ---------------------------------------------------------------------------
// Flow 1: register -> request -> approve to threshold -> ownership moves
// ---------------------------------------------------------------------------

#[test]
fn a_fully_approved_transfer_moves_ownership_in_the_registry() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 3);

    let asset_id = f.register_governed_asset(1);
    let recipient = Address::generate(&env);

    assert_eq!(
        f.registry.get_asset(&asset_id).owner,
        f.multisig_address,
        "the asset starts owned by the governing contract"
    );

    let request_id = f.request_transfer(&asset_id, &recipient);

    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig
        .approve_transfer_request(&f.approvers.get(1).unwrap(), &request_id);

    f.multisig.execute_transfer(&f.admin, &request_id);

    // The assertion the stubbed registry made impossible: ownership actually
    // changed in the *other* contract.
    assert_eq!(
        f.registry.get_asset(&asset_id).owner,
        recipient,
        "execute_transfer must move ownership in the registry, not just report success"
    );
}

// ---------------------------------------------------------------------------
// Flow 2: threshold not reached leaves no partial state anywhere
// ---------------------------------------------------------------------------

#[test]
fn a_transfer_below_the_threshold_leaves_ownership_unchanged() {
    let env = Env::default();
    let f = Fixture::new(&env, 3, 3);

    let asset_id = f.register_governed_asset(2);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    // One approval short.
    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig
        .approve_transfer_request(&f.approvers.get(1).unwrap(), &request_id);

    let result = f.multisig.try_execute_transfer(&f.admin, &request_id);
    assert!(result.is_err(), "execution below the threshold must fail");

    assert_eq!(
        f.registry.get_asset(&asset_id).owner,
        f.multisig_address,
        "a failed execution must leave ownership untouched"
    );

    // And no partial state in the multisig contract either: the request is
    // still pending and can still be completed.
    f.multisig
        .approve_transfer_request(&f.approvers.get(2).unwrap(), &request_id);
    f.multisig.execute_transfer(&f.admin, &request_id);

    assert_eq!(f.registry.get_asset(&asset_id).owner, recipient);
}

// ---------------------------------------------------------------------------
// Flow 3: an unauthorized actor is rejected at the approval boundary
// ---------------------------------------------------------------------------

#[test]
fn an_unauthorized_approver_is_rejected_and_cannot_reach_the_threshold() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 2);

    let asset_id = f.register_governed_asset(3);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    let stranger = Address::generate(&env);
    let result = f
        .multisig
        .try_approve_transfer_request(&stranger, &request_id);
    assert!(
        result.is_err(),
        "an address outside the approver set must be rejected"
    );

    // One legitimate approval is not enough on its own.
    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);

    assert!(
        f.multisig
            .try_execute_transfer(&f.admin, &request_id)
            .is_err(),
        "the rejected approval must not have counted toward the threshold"
    );
    assert_eq!(
        f.registry.get_asset(&asset_id).owner,
        f.multisig_address,
        "ownership must be unchanged"
    );
}

// ---------------------------------------------------------------------------
// Flow 4: the registry is genuinely consulted, not assumed
// ---------------------------------------------------------------------------

#[test]
fn a_request_for_an_unregistered_asset_is_rejected() {
    // The stubbed asset_exists returned `true` unconditionally, so this case
    // silently succeeded against an asset that did not exist.
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let missing = BytesN::from_array(&env, &[99u8; 32]);
    let result = f.multisig.try_create_transfer_request(
        &f.multisig_address,
        &missing,
        &category(&env),
        &Address::generate(&env),
        &BytesN::from_array(&env, &[0u8; 32]),
        &(env.ledger().timestamp() + 100_000),
        &None,
    );

    assert!(
        result.is_err(),
        "the registry must be consulted for existence"
    );
}

#[test]
fn a_request_for_a_retired_asset_is_rejected() {
    // asset_is_retired previously returned `false` unconditionally.
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(4);
    f.registry.retire_asset(&asset_id, &f.multisig_address);

    let result = f.multisig.try_create_transfer_request(
        &f.multisig_address,
        &asset_id,
        &category(&env),
        &Address::generate(&env),
        &BytesN::from_array(&env, &[0u8; 32]),
        &(env.ledger().timestamp() + 100_000),
        &None,
    );

    assert!(result.is_err(), "a retired asset must not be transferable");
}

#[test]
fn a_non_owner_cannot_raise_a_transfer_request() {
    // The ownership check was skipped entirely while the registry was stubbed,
    // so anyone could raise a request against any asset.
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(5);
    let stranger = Address::generate(&env);

    let result = f.multisig.try_create_transfer_request(
        &stranger,
        &asset_id,
        &category(&env),
        &Address::generate(&env),
        &BytesN::from_array(&env, &[0u8; 32]),
        &(env.ledger().timestamp() + 100_000),
        &None,
    );

    assert!(
        result.is_err(),
        "only the asset's owner or the admin may raise a request"
    );
}

// ---------------------------------------------------------------------------
// Flow 5: the audit trail spans both contracts
// ---------------------------------------------------------------------------

#[test]
fn a_completed_transfer_is_visible_in_both_contracts() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(6);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig.execute_transfer(&f.admin, &request_id);

    // Registry side: the new owner, and the asset listed under them.
    assert_eq!(f.registry.get_asset(&asset_id).owner, recipient);
    assert_eq!(f.registry.get_assets_by_owner(&recipient).len(), 1);

    // Multisig side: the request records this asset in its history.
    let history = f.multisig.get_asset_history(&asset_id, &0, &0);
    assert_eq!(history.len(), 1);
    assert_eq!(history.get(0).unwrap(), request_id);
}

#[test]
fn two_assets_are_governed_independently() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let first = f.register_governed_asset(7);
    let second = f.register_governed_asset(8);
    let recipient = Address::generate(&env);

    let request_id = f.request_transfer(&first, &recipient);
    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig.execute_transfer(&f.admin, &request_id);

    assert_eq!(f.registry.get_asset(&first).owner, recipient);
    assert_eq!(
        f.registry.get_asset(&second).owner,
        f.multisig_address,
        "an unrelated asset must be untouched"
    );
}

// ---------------------------------------------------------------------------
// Flow 5: [SC-73] cancel/reject are guarded by the request state machine
// ---------------------------------------------------------------------------

#[test]
fn cancel_after_execution_is_rejected() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(31);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig.execute_transfer(&f.admin, &request_id);

    assert!(
        f.multisig
            .try_cancel_transfer_request(&f.multisig_address, &request_id)
            .is_err(),
        "an executed request cannot be cancelled"
    );
    assert_eq!(f.registry.get_asset(&asset_id).owner, recipient);
}

#[test]
fn reject_after_execution_is_rejected() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(32);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig.execute_transfer(&f.admin, &request_id);

    assert!(
        f.multisig
            .try_reject_transfer_request(
                &f.approvers.get(0).unwrap(),
                &request_id,
                &BytesN::from_array(&env, &[0u8; 32]),
            )
            .is_err(),
        "an executed request cannot be rejected"
    );
    assert_eq!(f.registry.get_asset(&asset_id).owner, recipient);
}

#[test]
fn double_cancel_is_rejected() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(33);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    f.multisig
        .cancel_transfer_request(&f.multisig_address, &request_id);
    assert!(
        f.multisig
            .try_cancel_transfer_request(&f.multisig_address, &request_id)
            .is_err(),
        "a cancelled request cannot be cancelled again"
    );
}

#[test]
fn double_reject_is_rejected() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(34);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    f.multisig.reject_transfer_request(
        &f.approvers.get(0).unwrap(),
        &request_id,
        &BytesN::from_array(&env, &[0u8; 32]),
    );
    assert!(
        f.multisig
            .try_reject_transfer_request(
                &f.approvers.get(0).unwrap(),
                &request_id,
                &BytesN::from_array(&env, &[0u8; 32]),
            )
            .is_err(),
        "a rejected request cannot be rejected again"
    );
}

// ---------------------------------------------------------------------------
// Flow 6: [SC-72] approval-rule configuration edge cases
// ---------------------------------------------------------------------------

#[test]
fn a_zero_approver_rule_is_rejected() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let zero_rule = ApprovalRule {
        category: category(&env),
        required_approvals: 0,
        approvers: f.approvers.clone(),
        approval_timeout_secs: 86_400,
        auto_approve: false,
        priority: 1,
    };

    assert!(
        f.multisig
            .try_configure_approval_rule(&f.admin, &zero_rule)
            .is_err(),
        "a rule that requires zero approvers is meaningless and must be rejected"
    );
}

#[test]
fn a_request_for_an_unconfigured_category_is_rejected() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 1);

    let asset_id = f.register_governed_asset(35);
    let recipient = Address::generate(&env);
    let unconfigured_category = BytesN::from_array(&env, &[43u8; 32]);

    let result = f.multisig.try_create_transfer_request(
        &f.multisig_address,
        &asset_id,
        &unconfigured_category,
        &recipient,
        &BytesN::from_array(&env, &[0u8; 32]),
        &(env.ledger().timestamp() + 100_000),
        &None,
    );

    assert!(
        result.is_err(),
        "a category with no configured approval rule must be rejected (RuleNotFound)"
    );
}

#[test]
fn reconfiguring_a_rule_does_not_change_a_pending_request_s_requirement() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 2);

    let asset_id = f.register_governed_asset(36);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);

    // The pending request snapshot requires 2 approvals.
    assert_eq!(f.multisig.get_request(&request_id).required_approvals, 2);

    // Reconfigure the live rule to require 3 approvals.
    f.multisig.configure_approval_rule(
        &f.admin,
        &ApprovalRule {
            category: category(&env),
            required_approvals: 3,
            approvers: f.approvers.clone(),
            approval_timeout_secs: 86_400,
            auto_approve: false,
            priority: 1,
        },
    );

    // The pending request still confirms against its 2-approval snapshot,
    // so two approvals are enough to move ownership.
    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig
        .approve_transfer_request(&f.approvers.get(1).unwrap(), &request_id);
    f.multisig.execute_transfer(&f.admin, &request_id);

    assert_eq!(
        f.registry.get_asset(&asset_id).owner,
        recipient,
        "ownership must move at the snapshot threshold, not the new rule"
    );
}

// ---------------------------------------------------------------------------
// Flow 7: [#1511] a duplicate approval has its own error
// ---------------------------------------------------------------------------

#[test]
fn a_duplicate_approval_from_the_same_signer_returns_already_approved() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 3);

    let asset_id = f.register_governed_asset(50);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);
    let signer = f.approvers.get(0).unwrap();

    f.multisig.approve_transfer_request(&signer, &request_id);

    assert_eq!(
        f.multisig
            .try_approve_transfer_request(&signer, &request_id),
        Err(Ok(MultiSigError::AlreadyApproved)),
        "the same signer approving twice must report AlreadyApproved"
    );

    // The rejected duplicate must not have been counted a second time.
    assert_eq!(
        f.multisig.get_request(&request_id).received_approvals,
        1,
        "a duplicate approval must not increment the approval count"
    );
}

#[test]
fn already_approved_is_distinct_from_the_other_approval_refusals() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 3);

    let asset_id = f.register_governed_asset(51);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);
    let signer = f.approvers.get(0).unwrap();
    f.multisig.approve_transfer_request(&signer, &request_id);

    // Not an approver at all.
    let stranger = Address::generate(&env);
    assert_eq!(
        f.multisig
            .try_approve_transfer_request(&stranger, &request_id),
        Err(Ok(MultiSigError::ApproverNotAuthorized))
    );

    // The requester approving their own request. The fixture raises requests
    // as the multisig contract's own address, so that address is the
    // initiator.
    assert_eq!(
        f.multisig
            .try_approve_transfer_request(&f.multisig_address, &request_id),
        Err(Ok(MultiSigError::CannotApproveOwnRequest))
    );

    // A genuine repeat approval.
    assert_eq!(
        f.multisig
            .try_approve_transfer_request(&signer, &request_id),
        Err(Ok(MultiSigError::AlreadyApproved))
    );
}

#[test]
fn a_rejected_duplicate_does_not_block_the_remaining_approvers() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 3);

    let asset_id = f.register_governed_asset(52);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);
    let first = f.approvers.get(0).unwrap();
    let second = f.approvers.get(1).unwrap();

    f.multisig.approve_transfer_request(&first, &request_id);
    assert!(f
        .multisig
        .try_approve_transfer_request(&first, &request_id)
        .is_err());

    // A different signer can still complete the threshold, and the transfer
    // then executes: the duplicate left the request in a usable state.
    f.multisig.approve_transfer_request(&second, &request_id);
    f.multisig.execute_transfer(&f.admin, &request_id);

    assert_eq!(f.registry.get_asset(&asset_id).owner, recipient);
}

#[test]
fn a_repeat_approval_after_the_threshold_is_met_reports_the_request_state() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 2);

    let asset_id = f.register_governed_asset(53);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);
    let signer = f.approvers.get(0).unwrap();

    // One approval meets the threshold, so the request leaves Pending.
    f.multisig.approve_transfer_request(&signer, &request_id);

    // The status check runs before the duplicate check, so this is
    // RequestNotPending rather than AlreadyApproved.
    assert_eq!(
        f.multisig
            .try_approve_transfer_request(&signer, &request_id),
        Err(Ok(MultiSigError::RequestNotPending))
    );
}

// ---------------------------------------------------------------------------
// Flow 8: [#1509] conflicting approvals in the same ledger close
// ---------------------------------------------------------------------------
//
// Soroban applies the transactions of one ledger strictly one after another,
// so two signers who submit conflicting decisions in the same ledger close do
// not race: whichever lands first decides the outcome and the second is
// evaluated against the state the first left behind. The tests below model
// that as consecutive calls with no ledger advance between them, and assert
// the ledger position at the end so that claim is checked rather than assumed.

/// The `(sequence, timestamp)` of the current ledger.
fn ledger_position(env: &Env) -> (u32, u64) {
    (env.ledger().sequence(), env.ledger().timestamp())
}

fn reason(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0u8; 32])
}

#[test]
fn an_approval_then_a_reject_in_the_same_ledger_leaves_the_request_rejected() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 3);

    let asset_id = f.register_governed_asset(60);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);
    let ledger = ledger_position(&env);

    let approver = f.approvers.get(0).unwrap();
    let rejecter = f.approvers.get(1).unwrap();
    let late_approver = f.approvers.get(2).unwrap();

    // Signer A approves (1 of 2), then signer B rejects, in the same ledger.
    f.multisig.approve_transfer_request(&approver, &request_id);
    f.multisig
        .reject_transfer_request(&rejecter, &request_id, &reason(&env));

    let request = f.multisig.get_request(&request_id);
    assert_eq!(request.status, RequestStatus::Rejected);
    assert_eq!(
        request.received_approvals, 1,
        "the approval that landed first is kept on record, but it does not carry the request"
    );

    // The request is now terminal: a third signer cannot revive it and it
    // cannot execute.
    assert_eq!(
        f.multisig
            .try_approve_transfer_request(&late_approver, &request_id),
        Err(Ok(MultiSigError::RequestNotPending))
    );
    assert_eq!(
        f.multisig.try_execute_transfer(&f.admin, &request_id),
        Err(Ok(MultiSigError::NotEnoughApprovals))
    );
    assert_eq!(
        f.registry.get_asset(&asset_id).owner,
        f.multisig_address,
        "a rejected request must leave ownership untouched"
    );

    // The reject released the asset, so a fresh request can be raised.
    let replacement = f.request_transfer(&asset_id, &recipient);
    assert_ne!(replacement, request_id);

    assert_eq!(
        ledger_position(&env),
        ledger,
        "every call above must have landed in the same ledger"
    );
}

#[test]
fn a_reject_then_an_approval_in_the_same_ledger_is_refused() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 3);

    let asset_id = f.register_governed_asset(61);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);
    let ledger = ledger_position(&env);

    let rejecter = f.approvers.get(0).unwrap();
    let approver = f.approvers.get(1).unwrap();

    // The opposite order: the reject lands first, so the approval is
    // evaluated against a request that is no longer pending.
    f.multisig
        .reject_transfer_request(&rejecter, &request_id, &reason(&env));
    assert_eq!(
        f.multisig
            .try_approve_transfer_request(&approver, &request_id),
        Err(Ok(MultiSigError::RequestNotPending))
    );

    let request = f.multisig.get_request(&request_id);
    assert_eq!(request.status, RequestStatus::Rejected);
    assert_eq!(
        request.received_approvals, 0,
        "a refused approval must not be counted"
    );

    // And it left no approval flag behind, so the signer is not blocked from
    // approving a later request.
    let flagged = env.as_contract(&f.multisig_address, || {
        crate::approvals::was_approved(&env, request_id, &approver)
    });
    assert!(!flagged, "a refused approval must not be recorded");

    assert_eq!(f.registry.get_asset(&asset_id).owner, f.multisig_address);
    assert_eq!(ledger_position(&env), ledger);
}

#[test]
fn the_approval_that_meets_the_threshold_wins_over_a_later_reject_in_the_same_ledger() {
    let env = Env::default();
    let f = Fixture::new(&env, 2, 3);

    let asset_id = f.register_governed_asset(62);
    let recipient = Address::generate(&env);
    let request_id = f.request_transfer(&asset_id, &recipient);
    let ledger = ledger_position(&env);

    // Two approvals meet the threshold, so the request is Approved before
    // the third signer's reject is evaluated.
    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &request_id);
    f.multisig
        .approve_transfer_request(&f.approvers.get(1).unwrap(), &request_id);

    assert_eq!(
        f.multisig.try_reject_transfer_request(
            &f.approvers.get(2).unwrap(),
            &request_id,
            &reason(&env),
        ),
        Err(Ok(MultiSigError::RequestNotPending)),
        "an Approved request can no longer be rejected"
    );
    assert_eq!(
        f.multisig.get_request(&request_id).status,
        RequestStatus::Approved
    );

    // The late reject changed nothing, so the transfer still executes.
    f.multisig.execute_transfer(&f.admin, &request_id);
    assert_eq!(f.registry.get_asset(&asset_id).owner, recipient);

    assert_eq!(ledger_position(&env), ledger);
}

#[test]
fn each_request_has_its_own_storage_entry() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 2);
    let mut ids = std::vec::Vec::new();
    for seed in 1..=20u8 {
        let asset_id = BytesN::from_array(&env, &[seed; 32]);
        f.registry.register_asset(
            &asset(&env, &f.multisig_address, asset_id.clone()),
            &f.admin,
        );
        ids.push(f.multisig.create_transfer_request(
            &f.admin,
            &asset_id,
            &category(&env),
            &Address::generate(&env),
            &BytesN::from_array(&env, &[0u8; 32]),
            &(env.ledger().timestamp() + 100_000),
            &None,
        ));
    }

    env.as_contract(&f.multisig_address, || {
        for id in ids {
            assert!(env
                .storage()
                .persistent()
                .has(&crate::storage::DataKey::Request(id)));
        }
    });
}

#[test]
fn a_stale_approval_cannot_move_an_asset_that_changed_owner() {
    let env = Env::default();
    let f = Fixture::new(&env, 1, 2);
    let asset_id = BytesN::from_array(&env, &[7u8; 32]);
    f.registry.register_asset(
        &asset(&env, &f.multisig_address, asset_id.clone()),
        &f.admin,
    );
    let id = f.multisig.create_transfer_request(
        &f.admin,
        &asset_id,
        &category(&env),
        &Address::generate(&env),
        &BytesN::from_array(&env, &[0u8; 32]),
        &(env.ledger().timestamp() + 100_000),
        &None,
    );
    f.multisig
        .approve_transfer_request(&f.approvers.get(0).unwrap(), &id);

    let elsewhere = Address::generate(&env);
    f.registry
        .transfer_asset_ownership(&asset_id, &elsewhere, &f.multisig_address);

    f.multisig.execute_transfer(&f.admin, &id);

    assert_eq!(f.multisig.get_request(&id).status, RequestStatus::Cancelled);
    assert_eq!(f.registry.get_asset_info(&asset_id).owner, elsewhere);
}
