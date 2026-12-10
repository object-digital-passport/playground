# Amoy deployment review packet

Prepare an offline packet with the pinned [Specifications checkout](../localnet/README.md):

```sh
node amoy/prepare.mjs specifications-reference request.json > amoy-review.json
```

Supply a dedicated test deployer's public address, a new generation ID, two RPC operator labels
and explicit fee ceilings. The example below uses fictional inputs. Its caps illustrate the arithmetic
and need chain observations before an actual review.

```json
{
  "chainId": "80002",
  "generationId": "amoy-synthetic-review",
  "deployer": "0x1111111111111111111111111111111111111111",
  "rpcOperators": ["Operator A", "Operator B"],
  "confirmations": 12,
  "budget": {
    "gasLimits": {
      "ObjectDigitalPassport": "5000000",
      "ODPEditionUnits": "5000000",
      "ODPAuthorAttestation": "5000000",
      "ODPPassportConcerns": "5000000",
      "ODPHosting": "5000000",
      "ODPProfileDirectory": "5000000",
      "ODPRegistryRelations": "5000000",
      "ODPPassportProofRegistry": "5000000",
      "ODPWalletDocumentAnchor": "5000000",
      "ODPStatementJournal": "5000000"
    },
    "maxFeePerGas": "50000000000",
    "maxPriorityFeePerGas": "10000000000",
    "maxTotalFeeWei": "3000000000000000000"
  }
}
```

The proposal records nonce-zero address predictions, registry bindings, release and ABI digests,
creation-data and runtime hashes and the fee bound. The bound is the sum of the ten gas caps
multiplied by `maxFeePerGas`, in wei of test POL. The recovery template binds all planned entries
to the proposal digest. It contains no transaction hashes or observations.

Before approving a funded rehearsal, independently check network and genesis identity, operator
independence and a common confirmed block. Check the deployer's pending and confirmed nonce,
balance and proposed fee caps against that network. The sample labels only identify the intended
operators. A runtime send path must enforce the approved testnet budget at broadcast and check
receipts, bindings and runtime hashes independently. The offline packet has no send path.

## Read-only checks on the candidate network

After separate approval to query the two Amoy providers, configure their HTTPS endpoint URLs
in `ODP_AMOY_RPC_A` and `ODP_AMOY_RPC_B`. Provide a genesis hash obtained independently of those
requests. The URLs stay outside the review packet and are omitted from the command output.

```sh
node amoy/readiness.mjs specifications-reference amoy-review.json "$AMOY_GENESIS_HASH" \
  --authorize-read-only-amoy-rpc > amoy-readiness.json
```

The verifier reconstructs the review packet from the pinned ABI8 bundle, compares both network
and genesis observations, and selects a common block at the requested confirmation depth. It
checks the deployer's nonce, test balance and fee headroom, and predicted addresses for existing
code or a nonzero nonce. It rechecks the block hash, genesis and deployer pending nonce before
returning. Its report refers to observed state at specific points in time. Recheck that state
before any later send, and assess operator independence separately. Use a fresh packet if the
deployer, fee limits, release or intended generation changes.

## Verify a completed deployment

After an authorized deployment, retain the original review packet separately from the recovered journal.
Use its journal template and fill each planned entry with the actual transaction hash. Keep the original
contract order, addresses, nonces and proposal digest.

```sh
node amoy/verify-deployment.mjs specifications-reference amoy-review.json amoy-journal.json "$AMOY_GENESIS_HASH" \
  --authorize-read-only-amoy-rpc > amoy-deployment-observation.json
```

The two configured readers must agree on a common confirmed block and on each transaction's inclusion,
receipt and charged fee. The command checks the exact creation data, sender, nonce, destination, protocol
runtime hashes at the common block and all nine satellite bindings. Fee checks compare both the
transaction caps and the observed fees with the reviewed bounds. The resulting file is a read-only
observation for review. Check operator independence separately and retain the journal for reconciliation.

## Hand off the exact deployment intent to a signer

```sh
node amoy/signer-handoff.mjs unsigned specifications-reference amoy-review.json > unsigned.json
node amoy/signer-handoff.mjs check-signed specifications-reference amoy-review.json signed.json > amoy-journal.json
```

The first command reconstructs each typed transaction from the reviewed packet and pinned
ABI8 bundle. It emits the unsigned bytes and hash, nonce, intended signer and expected
deployment address. It uses the exact reviewed caps. Rebuild and review the packet if
a signer needs changed fees, gas limits or any other transaction field. The second command
takes an array of ten signed raw transactions in the reviewed contract order and checks the
recovered signer and signed fields. Its journal omits the raw signed transactions and marks
the hashes as unobserved. Keep the signed inputs private until separately authorized broadcast.

For a synthetic rehearsal with a temporary local key, an in-process chain and no public RPC:

```sh
node amoy/rehearse-signer.mjs specifications-reference --authorize-local-transactions
```

The rehearsal rejects changed chain and fee fields, deploys all ten contracts, and checks
receipts, code hashes and on-chain bindings. Its two readers share one simulated node.
Independent Amoy operators and external wallet compatibility still require live checks.

The deployment report includes `bundleGenerationCandidate`, constructed by the canonical
Specifications builder from the checked registry and satellite receipts. The local rehearsal
checks it against the bundle-generation schema. Keep the whole observation with the candidate:
the outer observation carries genesis, the common block and the separate operator review status.
A simulated observation is for fixture verification. Public catalog changes require separate
publication approval and an observation from the intended public chain.

### Check a passport directly

Use the deployment observation retained from the reviewed deployment, a trusted genesis hash, a passport JSON document, and a locator JSON object with `chainId` (the string `80002`), `generationId`, `registry` (lowercase), and `passportId` (the ODP identifier).

```sh
node amoy/verify-passport.mjs SPECIFICATIONS LOCATOR.json OBSERVATION.json PASSPORT.json GENESIS_HASH --authorize-read-only-amoy-rpc
```

The checker uses the same RPC configuration as the deployment checker. It verifies the pinned ABI8 registry runtime, the retained deployment block hash, and the passport fields and commitments at a common block at the deployment's confirmation depth. The report records the issuer address, revocation status, and registration time. Issuer identity, physical authentication, attached payload bytes, and the original mint receipt require separate evidence. Confirm RPC operator independence separately.

The signer rehearsal exercises this path with a synthetic passport and rejection cases on an isolated Hardhat network. Both adapters in that rehearsal use the same local node.
