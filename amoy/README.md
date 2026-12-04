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
