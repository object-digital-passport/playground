# Localnet input preflight

Verify the source revision, release file and runtime dependency lock before using the Localnet deployment inputs.

```sh
git clone https://github.com/object-digital-passport/specifications.git specifications-reference
git -C specifications-reference switch --detach 664455e981ccbbb62859ea5f78495fee316e32b5
node localnet/verify-inputs.mjs specifications-reference
```

The preflight checks exact on-disk SHA-256 values against [the lock](specifications-lock.json). The lock records the canonical release hash used by the Specifications deployer and the raw hash of the matching published ABI8 bundle. The chain lockfile pins the runtime tools at the selected revision. The release bundle embeds its original build inputs and compiler information.

This command reads local files and Git metadata. Starting the isolated network, verification, offline preparation and archive handling have separate commands.

## One command

With the pinned checkout prepared as above (`specifications-reference/` next to `package.json`, ignored by Git):

```sh
npm run localnet
```

It starts a fresh isolated chain, deploys the ten ABI8 contracts, mints the two synthetic passports, verifies them and serves the review page at `http://127.0.0.1:4180/issuance`. Ctrl-C stops everything. Evidence lands in `local-data/run-<timestamp>/`.

## Start a fresh, read-only Localnet

After installing dependencies in the pinned Specifications checkout, start an isolated Hardhat network:

```sh
node localnet/start.mjs specifications-reference local-data/localnet-run-01
```

Create the parent directory first (for example, `mkdir -p local-data`). Each run requires a new session
directory. The command starts chain 31337 on a free port at 127.0.0.1, creates two ephemeral funded test
accounts in genesis and records their public addresses, the endpoint and genesis hash in `session.json`.
The session is tied to the running process. Restart into a different directory to get a new generation ID,
accounts and genesis. Ctrl-C stops the session.

The endpoint provides read methods. Deployment and issuance require a separately authorized workflow.
A fresh session stays at block zero. The repository test exercises two live genesis states with
`ODP_SPECIFICATIONS="$PWD/specifications-reference" npm run test:localnet-start`.

## Prepare and deploy the pinned ABI8 generation

Run the read-only plan from the pinned checkout and use a new output directory:

```sh
node localnet/deploy.mjs --plan specifications-reference local-data/localnet-plan-01
```

The plan records the release digest, genesis and deployment identity, along with the deployer, predicted
addresses, expected runtime hashes and creation-data hashes for the registry and nine satellites. The
planning process exits at block zero. It creates no deployment journal or catalog.

Once Localnet transactions are authorized, start a **new** isolated session:

```sh
node localnet/deploy.mjs --deploy specifications-reference local-data/localnet-deploy-01 --authorize-local-transactions
```

The deploy command records a fresh plan for that session and gives the pinned Specifications deployment
state machine a signer backed by the in-process test chain. It leaves the network open on success. It
writes the deployment journal to `deployment.json`, the canonical generation manifest to
`deployment.json.generation.json` and the Playground catalog to `catalog.json` after read-only revalidation.
The public loopback endpoint continues to serve read methods. Each session has its own genesis and
ephemeral account addresses. A later session requires its own deployment and manifest.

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

## Prepare unsigned issuance from the synthetic batch

Provide a local context JSON containing `generation` (an active Playground Localnet catalog entry),
`issuer` (the lowercase test account address), `issuerType` (`C` or `B`) and `preparedAt`
(the UTC timestamp of the original preparation, to whole seconds ending in `Z`).

```sh
node localnet/prepare-issuance.mjs specifications-reference context.json fixtures/demo-batch.csv fixtures/demo-report.txt > issuance-plan.json
```

The mapper creates one digital passport document for each unique synthetic record. The mock report is the
digital payload, and the lot, serial, expiry and imported claimant are included as attributed metadata in
the off-chain document. Keep the exact report bytes and the generated canonical document bytes for
archive creation. The output displays the actor, generation, public mint fields, commitment hashes and
number of mint transactions. Profile registration, gas estimation and chain status are outside offline preparation.

Reuse the saved context and issuance plan for retries. An operation ID is scoped to the generation,
registry, issuer account and imported issuer/lot/serial. An exact repeated row is excluded; differing
metadata for a repeated key within one import causes failure. The canonical ABI8 operation digest
changes when the mint inputs change. A committed operation with a different digest requires explicit
reconciliation. A submitter must verify the live generation, profile, quota and UTC month and check
the current operation state before any signing request.

Run the preparation test with `ODP_SPECIFICATIONS="$PWD/specifications-reference" npm run test:localnet-issuance`.
It compares CSV and JSON, encodes each planned call with the actual pinned ABI and exercises stale
generations, repeats, changed metadata and tampered evidence.

## Reconcile issuance after interruption

Use the saved plan and the independently retained catalog with the original loopback endpoint.

```sh
node localnet/reconcile-issuance.mjs specifications-reference catalog.json issuance-plan.json http://127.0.0.1:8545
```

The command recomputes operation IDs and canonical mint digests before querying RPC. It verifies the
pinned deployment and reads `getMintOperation(issuer, operationId)` for each planned mint at one
recorded block. The block hash and deployment identity are checked again before returning the report.

- `commit-matches` includes the assigned passport ID and matching registry digest. Verify the original
  receipt separately before packing an issued archive.
- `digest-conflict` includes the observed digest and passport ID for investigation.
- `no-commit-observed` means the operation was absent at the reported block. Check pending or unknown
  transaction outcomes before deciding whether to retry.
- `duplicate-excluded` retains the original row reference and requires no contract call.

## Verify a mint receipt before packing

With the saved plan, catalog and a transaction hash from the authorized Localnet run:

```sh
node localnet/verify-mint-receipt.mjs specifications-reference catalog.json issuance-plan.json 1 0xTRANSACTION_HASH http://127.0.0.1:8545 > receipt.json
```

Use the row number in the saved plan and the full transaction hash. The verifier checks the original
deployment, sender, destination and exact `mintDigital` input. It compares the successful receipt,
both ABI8 mint events, the registry operation at that block and transaction inclusion in the block.
The output conforms to the canonical bundle receipt schema on success. Keep it with the matching
canonical passport and original evidence for the archive. This command covers direct registry calls
by the saved issuer account and verifies inclusion through the selected Localnet RPC.

## Run the synthetic issuance walkthrough

Once deployment, profile registration and the two synthetic mints are authorized for Localnet, add
`--issue-demo` to the deploy command:

```sh
node localnet/deploy.mjs --deploy specifications-reference local-data/localnet-demo-01 --authorize-local-transactions --issue-demo
```

The runner prepares the fixture batch, registers the second temporary account as issuer and checkpoints
after the first mint. It saves an intermediate reconciliation report and resumes in the same Localnet
process. When the registry already contains an intent, the runner uses its saved transaction hash.
A known transaction with an unknown outcome stops the run for investigation.

The session directory contains `synthetic-issuance/issuance-plan.json`, `issuance.ndjson`, the
intermediate reconciliation report and one verified `.odpass` per unique row. Each archive contains the
original report and the receipt verified against the selected Localnet. A process restart loses the
in-memory chain; the verification reports supplement the local archive and deployment journal.

Use `--replay-demo` in place of `--issue-demo` for a noninteractive run that closes the session after
verification. This mode uses the same Localnet authorization argument and checks the intermediate
checkpoint and final registry count before exiting.

## Retire or replace a Localnet generation

Create a new catalog file when a Localnet generation goes out of service:

```sh
node localnet/update-catalog.mjs retire catalog.json "$GENERATION_ID" retired-catalog.json
node localnet/update-catalog.mjs replace catalog.json "$GENERATION_ID" next-catalog.json reset-run/catalog.json
```

Use the second form after a separately verified fresh deployment. It adds the new generation and
retains the previous entry with status `retired`. A replacement needs a distinct generation ID and
genesis hash even if compiler inputs and contract addresses repeat. Clients using the updated catalog
refuse to write through old locators and keep their original read identity.

Retain the previous catalog, trusted generation manifests, archives and deployment journals. Archive
integrity can be verified from retained files. A live chain answer still requires the historical network
and is unavailable when the in-memory session closes.

## Verify an archived passport against Localnet

An independent reader can verify a unique digital passport from the archive and two retained
manifests while the original Localnet is available. The issuer's plan and the source files are
unnecessary for this check.

```sh
node localnet/verify-passport.mjs specifications-reference passport.odpass trusted-generation.json catalog.json http://127.0.0.1:8545
```

The client restores the archive into temporary storage, checks the independently pinned deployment and
compares its card, classification and commitments with ABI8 state at a recorded block. It reconstructs
the mint digest from the archive and verifies the mint transaction and both events. The report includes
the observed revocation state. It leaves identity and physical evidence at their independent statuses.
The offline archive verifier remains available after the chain stops.
