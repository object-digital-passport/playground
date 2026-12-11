# Partner workflow tests

Future end-to-end tests: environment mismatch rejection, file tampering detection, edition duplicate handling, zero-balance sponsorship when implemented, expiry and budget limits, safe cancellation and export. Core contract unit/fuzz/invariant tests remain in Specifications. The starter does not contain an executable blockchain test suite.

Run the local fixture check (Node 22, no dependencies): `node tests/validate-fixtures.mjs`. It validates `fixtures/sample-object.json`, `deployments/manifest.json` and the 0.8 proposal fixture, and also confirms bad inputs are rejected. CI runs it on every PR. This is a structural check only, not the on-chain capability test in Specifications.
