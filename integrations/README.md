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
[read-only reconciliation](../localnet/README.md). The sample is loopback-only and covers preparation.
Registration, authorization, submission and securing a shared service require their own integration.
