# Localnet input preflight

Verify the source revision, release file and runtime dependency lock before using the Localnet deployment inputs.

```sh
git clone https://github.com/object-digital-passport/specifications.git specifications-reference
git -C specifications-reference switch --detach 664455e981ccbbb62859ea5f78495fee316e32b5
node localnet/verify-inputs.mjs specifications-reference
```

The preflight checks exact on-disk SHA-256 values against [the lock](specifications-lock.json). The lock records the canonical release hash used by the Specifications deployer and the raw hash of the matching published ABI8 bundle. The chain lockfile pins the runtime tools at the selected revision. The release bundle embeds its original build inputs and compiler information.

This command reads local files and Git metadata. Localnet startup, deployment identity, issuance, restore and CI are separate implementation steps.

## Verify a locator on a running Localnet

Install the chain dependencies in the pinned checkout before running the read-only verifier.

```sh
npm ci --prefix specifications-reference/chain --ignore-scripts
node localnet/verify-locator.mjs specifications-reference catalog.json locator.json http://127.0.0.1:8545
```

The catalog uses `format: "odp-playground-catalog-1"` and a `generations` array. Each generation records the deployment identity, lifecycle status and exact contract roster checked by [the generation validator](generation.mjs). A locator contains a full `generationId`, `chainId`, registry address and assigned ODP `passportId`. After a reset, assign a new generation ID and retain the old catalog entry with status `retired`. Resolving a retired entry for a read preserves its identity. Live verification requires the original chain history.

The command validates the locator and pins, then reads the chain and genesis identity, the recorded deployment block, and all ten runtimes and nine registry bindings at that block. It confirms the chain identity again after the contract reads. Successful deployment verification says which generation the locator points to. Passport lookup and document verification are subsequent checks.

To exercise the read-only CLI against fixture responses built from the actual pinned release:

```sh
ODP_SPECIFICATIONS="$PWD/specifications-reference" npm run test:localnet-rpc
```

## Pack and restore a Localnet archive

Python 3 provides the ZIP envelope. Use the pinned Specifications chain dependencies for the canonical bundle checks.

```sh
node localnet/archive.mjs pack specifications-reference bundle-directory trusted-generation.json passport.odpass
node localnet/archive.mjs verify specifications-reference passport.odpass trusted-generation.json
```

The input directory contains the canonical `passport.json`, `generation.json`, `receipt.json`, `manifest.json` and original payloads under `files/<sha256>`. Keep the trusted bundle-generation manifest independently of the archive. The commands require chain 31337 and ABI8. Pack preserves the input bytes, validates them before writing the local archive and refuses to replace an existing archive.

The restore command reads the ZIP into isolated temporary storage, checks the bundle and prints its locator, document hash and evidence states. The Localnet tool accepts the single-volume, uncompressed ZIP subset emitted by its pack command. It validates file names, entry counts, metadata and size limits before extracting. With the pinned manifest available locally, it requires no wallet, RPC or original storage host. Receipt contents and live chain history need independent chain evidence.

Run the fixture test with `ODP_SPECIFICATIONS="$PWD/specifications-reference" npm run test:localnet-archive`. It removes the source directory before restoring from the archive.
