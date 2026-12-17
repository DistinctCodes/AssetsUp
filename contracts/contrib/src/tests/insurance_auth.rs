#![cfg(test)]

use crate::insurance::{InsurancePolicy, PolicyStatus};
use crate::{ContribContract, ContribContractClient};
use soroban_sdk::{testutils::Address as _, Address, BytesN, Env};

fn setup(env: &Env) -> (ContribContractClient<'_>, Address) {
    let admin = Address::generate(env);
    let client = ContribContractClient::new(env, &env.register(ContribContract, ()));
    env.mock_all_auths();
    client.initialize(&admin);
    (client, admin)
}

fn policy(env: &Env, insurer: &Address) -> InsurancePolicy {
    InsurancePolicy {
        policy_id: BytesN::from_array(env, &[1; 32]),
        holder: Address::generate(env),
        insurer: insurer.clone(),
        asset_id: BytesN::from_array(env, &[2; 32]),
        coverage_amount: 1_000,
        premium: 10,
        start_date: 0,
        end_date: 100,
        status: PolicyStatus::Active,
    }
}

#[test]
fn rejects_a_mismatched_asset_id() {
    let env = Env::default();
    let (client, admin) = setup(&env);
    let other = BytesN::from_array(&env, &[9; 32]);

    assert!(client
        .try_create_policy(&other, &policy(&env, &admin))
        .is_err());
}

#[test]
fn only_approved_insurers_may_create_policies() {
    let env = Env::default();
    let (client, admin) = setup(&env);
    let insurer = Address::generate(&env);
    let data = policy(&env, &insurer);

    assert!(client.try_create_policy(&data.asset_id, &data).is_err());

    client.set_approved_insurer(&admin, &insurer, &true);
    client.create_policy(&data.asset_id, &data);
    assert!(env.auths().iter().any(|(who, _)| *who == data.holder));
}
