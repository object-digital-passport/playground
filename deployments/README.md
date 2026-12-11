# Deployment manifests

The manifest is empty until an experimental deployment is reviewed. Record chain ID, generation, core/satellite addresses, source commit, ABI hash and code hashes; distinguish demo, Localnet, Amoy and experimental Mainnet. Do not store private keys or provider tokens. Mainnet activation is manual and requires separate approval.

Field names checked by `tests/validate-fixtures.mjs`: `environment` (demo|localnet|amoy; amoy=80002, localnet=31337), `generation`, `chainId`, `sourceCommit`, `registry`, `satellites[]`, `abiHash`, `codeHashes` (object: registry and each satellite address → one 32-byte runtime code hash).
