# Localnet input preflight

Verify the source revision, release file and runtime dependency lock before using the Localnet deployment inputs.

```sh
git clone https://github.com/object-digital-passport/specifications.git specifications-reference
git -C specifications-reference switch --detach 664455e981ccbbb62859ea5f78495fee316e32b5
node localnet/verify-inputs.mjs specifications-reference
```

The preflight checks exact on-disk SHA-256 values against [the lock](specifications-lock.json). The lock records the canonical release hash used by the Specifications deployer and the raw hash of the matching published ABI8 bundle. The chain lockfile pins the runtime tools at the selected revision. The release bundle embeds its original build inputs and compiler information.

This command reads local files and Git metadata. Localnet startup, deployment identity, issuance, restore and CI are separate implementation steps.
