# Partner workflow tests

Run the shared batch and Localnet generation tests with `npm test` (Node.js 22 or newer). `npm run lint` syntax-checks every module. For research experiments follow [RUNBOOK.md](RUNBOOK.md).

To reproduce the independent browser runs locally:

```sh
npm ci
npx playwright install chromium webkit
npm run test:browser
```

The browser tests start a temporary loopback server and use fresh Chromium and WebKit contexts. They cover sample loading, equivalent CSV and JSON imports, duplicate detection before simulation, an original and altered report, and the simulated JSON export. After the page loads, Chromium runs in offline mode and both browsers block all page requests. The tests record wallet access and network requests and expect zero wallet reads and zero external requests.

See the [Localnet instructions](../localnet/README.md) for the read-only ABI8 RPC fixture test, including issuance reconciliation and mint receipt verification.

The [Localnet archive test](../localnet/README.md) exercises pack and restore with canonical fixture inputs and no chain or file host. It checks that a replaced payload, missing original and mismatched trusted manifest fail.

The [Localnet issuance preparation test](../localnet/README.md) checks deterministic CSV/JSON results and ABI8 encoding locally.

The [Localnet startup test](../localnet/README.md) opens two isolated Hardhat sessions on loopback and checks that their genesis hashes and accounts differ and the chain stays at block zero. It also runs the ABI8 deployment planner and checks that deployment without an explicit authorization argument is refused.

The standard suite tests the synthetic issuance checkpoint and replay logic with a transaction adapter
fixture. The complete `--issue-demo` run sends transactions only in the isolated Localnet and has an
explicit authorization argument.

## Reproduce the CI checks locally

From a fresh Playground checkout with Node.js 22 and Python 3, use the pinned reference checkout
described in the [Localnet instructions](../localnet/README.md):

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix specifications-reference/chain
ODP_SPECIFICATIONS="$PWD/specifications-reference" npm run test:localnet-preflight
npx playwright install chromium webkit
npm run test:browser
```

The workflow runs the above verification on pushes and pull requests. A manual dispatch with
`authorize_local_transactions` also exercises deployment, profile registration, issuance,
reconciliation and archive checks on an ephemeral Hardhat chain. The checkpoint must show exactly one
committed row and one unsubmitted row, and the repeated row remains excluded. After resuming, the registry
must return exactly the two passport IDs verified by the receipt client. The workflow runs no funded
public chain steps.

## 0.8 development

The [unified validation backlog](0.8-validation-backlog.md) maps planned experiments to Playground issues and Specifications proposals. Core contract unit, fuzz and invariant tests remain in Specifications. Zero-balance sponsorship, budget limits and cancellation still need end-to-end tests here.
