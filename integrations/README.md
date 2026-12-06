# Integration examples

Use pinned ODP SDKs and published experimental ABIs. Add partner examples here, not duplicate core implementations. Verify supported operations and network boundaries, and use only synthetic fixtures in examples.

## Prepare an unsigned Localnet batch

Use the same pinned Specifications checkout and issuance context as the [Localnet CLI](../localnet/README.md).
Reuse the synthetic [CSV](../fixtures/demo-batch.csv), [JSON](../fixtures/demo-batch.json) and
[mock report](../fixtures/demo-report.txt) as ERP export samples.

### Node SDK consumer

Run from the repository root after installing dependencies in the pinned Specifications checkout.

```js
import { readFile } from 'node:fs/promises';
import { openIssuancePlanner } from './integrations/issuance.mjs';

const planner = await openIssuancePlanner('./specifications-reference');
const plan = await planner.prepare({
  context: planner.parseJSONBytes(await readFile('context.json')),
  format: 'csv',
  batchBytes: await readFile('fixtures/demo-batch.csv'),
  reportName: 'demo-report.txt',
  report: await readFile('fixtures/demo-report.txt'),
});
console.log(JSON.stringify(plan, null, 2));
```

### Loopback HTTP example

```sh
node integrations/serve.mjs specifications-reference
```

POST JSON to `http://127.0.0.1:4180/v1/issuance/prepare` with `context` (the same JSON object as the CLI),
`format` (`csv` or `json`), `batch` (the UTF-8 file text) and `report`
(`{ "name": "demo-report.txt", "base64": "..." }`, using the original file bytes).

A successful request returns the same unsigned plan as the CLI and SDK. Save it as local JSON for
[read-only reconciliation](../localnet/README.md). The sample listens on loopback.
Registration, authorization, submission and securing a shared service require their own integration.

### Read and export saved row statuses

Start the loopback service with a locally retained catalog and the endpoint of its isolated generation.

```sh
node integrations/serve.mjs specifications-reference 4180 catalog.json http://127.0.0.1:8545
curl --json @issuance-plan.json http://127.0.0.1:4180/v1/issuance/status
curl --json @issuance-plan.json http://127.0.0.1:4180/v1/issuance/export > issuance-status.json
```

These requests take the saved unsigned plan as the JSON body. Configure the RPC and catalog at
startup. The status and download contain the same row outcomes and the block hash used for all
operation reads. The service returns an error if the saved plan is inconsistent or the snapshot
changes during the read. A missing operation at the reported block requires further investigation
before retrying. The application retains its own plans, reports and transaction journal.

The equivalent SDK call is:

```js
import { openIssuanceStatus } from './integrations/status.mjs';

const status = await openIssuanceStatus('./specifications-reference', 'catalog.json', 'http://127.0.0.1:8545');
const report = await status.reconcile(await status.readPlan('issuance-plan.json'));
console.log(JSON.stringify(report, null, 2));
```

See [the batch comparison](BATCH_COMPARISON.md) for the 1, 100 and 1,000 unit fixtures.

### Preview public mint fields and estimated gas

With the same saved plan, catalog and endpoint, use any of these entry points:

```sh
node localnet/reconcile-issuance.mjs specifications-reference catalog.json issuance-plan.json http://127.0.0.1:8545 --preview
curl --json @issuance-plan.json http://127.0.0.1:4180/v1/issuance/preview
```

In the SDK use `status.reconcile(plan, { preview: true })`. The preview includes the
issuer, target, exact public mint arguments, and any gas and base fee component
available for each unresolved row at the observed block. The unsigned transaction
for an unresolved row includes the chain, from/to addresses, zero value and exact
ABI calldata. It omits nonce and fees so an authorized external signer can select
them against current chain state. Committed rows are
skipped and duplicate rows stay excluded. An unavailable estimate is reported
without treating it as zero. Estimates simulate each row independently at one
snapshot. The base fee component excludes priority fees and does not cap the
fee at later execution. No transaction is sent by the preview.

### Verify a receipt returned by a signer

With the Localnet catalog and RPC configured, POST to `/v1/issuance/receipt` with
`plan` (the saved unsigned plan object), `row` (its one-based integer row number)
and `transactionHash` (the hash returned by the signer). The SDK exposes the same
request as `status.verifyReceipt({ plan, row, transactionHash })`.

The response is the ABI8-compatible receipt returned by the
`localnet/verify-mint-receipt.mjs` CLI. Verification checks the original sender,
target, calldata, successful receipt, operation digest and canonical inclusion.
A duplicate row or malformed request returns 422. An unavailable or unverified
transaction returns 503. Keep the transaction hash for reconciliation when
verification is incomplete.

### Prepare and review a plan in the browser

Start the same loopback HTTP example with its catalog and RPC configured, then open
`http://127.0.0.1:4180/issuance`. Open **Prepare an issuance plan**, select the
Localnet context JSON, a CSV or JSON batch and the report attachment, then prepare
and export the unsigned plan. Select that file under **Saved issuance plan** to
review it. The page shows row
status, the observed block, estimated gas, and expandable public mint fields.
Export the preview JSON to retain the snapshot and the unsigned request for each
unresolved row.

To verify a transaction returned by a signer, select its prepared row in **Verify mint
receipt**, paste the transaction hash and submit. Export the receipt JSON after the
server verifies it against the saved plan. Changing the row or hash clears the
previous receipt result.
