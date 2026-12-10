# Chain abstraction — one profile, one canonical registry

**Status:** proposed v0.8 engineering scenario; no running integration or deployment. [Tracking #230](https://github.com/object-digital-passport/specifications/issues/230) · [Research](https://github.com/object-digital-passport/research/blob/main/technologies/blockchain/chain-abstraction.md) · [0.8 proposal](https://github.com/object-digital-passport/specifications/blob/development/0.8/docs/proposals/v0.8-chain-abstraction.md).

## Objective and environment

Demonstrate that a user with a TON or Solana signing credential can register a synthetic object in the same Polygon ODP registry as an EVM user, without buying POL, while retaining sole authorization. Test one account/profile with two independent credentials, not two registries. No wallet is needed to read the result. A sponsor pays POL; external currency settlement is optional and separately tested.

1. Wallet-free demo using synthetic data, explicitly simulated.
2. Disposable EVM Localnet: pin v0.7-compatible core and satellites, account factory, validator code hashes, EntryPoint if used, schema/SDK/ABI and test vectors. Implement secp256k1 baseline then Ed25519 test vectors; compare ERC-4337 and simple signed-call execution. Use isolated TON/Solana test wallets or fixtures; no production secrets.
3. Amoy (80002): only after local tests and explicit deployment approval, isolated experimental contracts, addresses and test tokens. Pin generation/chain/registry/account code and reject unknown manifests. No production fallback. Gram Wallet is documented as mainnet-only; test its connection/signData separately when permitted, using an explicit mainnet-signing context and test action targeting Amoy if technically supported and policy-compliant. Never send real tokens or record personal data; any real network write or budget needs separate approval.
4. Optional isolated TON testnet benchmark for minimal equivalent registry. No authoritative production records.

## Test script / acceptance evidence

- [ ] Connect EVM wallet and register new smart account as issuer in a pinned local registry. Confirm stable address and role with direct calls.
- [ ] Enroll a second credential with existing authorized consent plus new-key proof; test TON Connect signData and Solana message signing where supported. Document exact signed bytes, domain, account binding and user-visible consent. ton_proof alone is not write authorization.
- [ ] Construct an intent binding chain, generation, account, target, action/calldata digest, nonce, deadline and credential/version. Submit with a replaceable untrusted relayer/bundler. Verify the signature on Polygon or independently verifiable proof. Confirm the account, not relayer, appears as authorized issuer.
- [ ] Register synthetic passport and append eligible statement using two credentials of same profile; verify both via an independent RPC/client and .odpass receipt. Ensure no records written to a competing registry. Audit all nine satellite permission and ERC-1271/ECDSA assumptions.
- [ ] Exercise sponsor-paid gas with test POL and direct fallback; simulate optional GRAM/SOL/USDT reimbursement separately. Confirm sponsor cannot sign, mint, change roles or recover the account. Payment failure/refund cannot duplicate mint; no token purchase required.
- [ ] Revoke/rotate credential, retain profile/records; test recovery under lost and compromised key scenarios. WalletTg address-preserving rotation requires verified fresh state or explicit ODP-key semantics, not untrusted current-key claims.
- [ ] Negative tests: wrong chain/registry/target/account/role/action, replay, expired/altered payload, invalid signature, stale external state, compromised relay, malicious module, revoked key, unavailable sponsor or wallet, failed payment, concurrent submissions; independent read must survive all optional service failures.
- [ ] Compare direct EVM vs smart account vs external proof vs isolated TON design: first-use and marginal gas/fees, calldata/proof sizes, state growth, latency/finality, user steps/failure rates, fee sensitivity and long-term TON storage. Record timestamped FX, network configuration, exact receipts and failure logs.
- [ ] Test actual Gram Wallet onboarding on eligible devices, unsupported features and unavailable accounts; respect Telegram Mini App blockchain restrictions and use external test UI where permitted. Do not publish unsupported production capability.
- [ ] Export reproducible commands, pinned versions, synthetic inputs, conformance vectors, receipts and independent verification instructions; record residual trust assumptions, compatibility and v1 recommendation in Research.

## Exit criteria

One profile ID, one registry, two authorized credentials, two valid writes, no second canonical database, no mandatory proprietary provider or ODP server. No escalation or forgery by the relayer/sponsor; no hidden migration of historic profiles. Fail closed if wallet/proof unsupported. No real partner data or Mainnet transactions. Experiments only; specification acceptance and any deployment require separate review.
