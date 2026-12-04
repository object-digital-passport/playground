# Partner workflow tests

Run the shared batch and Localnet generation tests with `npm test` (Node.js 22 or newer).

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
