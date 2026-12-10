# Batch record comparison

Run with the pinned [Specifications checkout](../localnet/README.md) and its installed chain dependencies.

```sh
node integrations/compare-batch-models.mjs specifications-reference
```

The comparison uses the same synthetic report and sequential, four-character serials. A profile already
exists for all three modeled paths. The transaction counts follow the pinned ABI8 entry points. They
exclude profile registration, deployment, print finalization, external index writes and storage fees.

| Units | Individual mints | Edition mint and open | Activations if every unit activates | Lot document attestation if published |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 2 | 1 | 1 |
| 100 | 100 | 2 | 100 | 1 |
| 1,000 | 1,000 | 2 | 1,000 | 1 |

| Units | Individual canonical passport JSON | Edition public address list | Lot row set and manifest | Sibling hashes in one sampled proof |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1,150 B | 43 B | 267 + 183 B | 0 B |
| 100 | 115,000 B | 4,300 B | 23,730 + 185 B | 224 B |
| 1,000 | 1,150,000 B | 43,000 B | 237,030 + 186 B | 320 B |

The columns measure different artifacts. They omit service JSON, ZIP overhead, the shared report,
transport copies and the edition's one passport. Proof sizes count raw sibling hashes for the sampled
last unit, excluding serialization, the row and signatures.

- **Individual passport.** Each unit's digital record has its own registry entry and committed
  passport document. Retrying the batch must reconcile each operation separately. Availability and
  physical observations require separate evidence.
- **Edition.** The issuer uses a B profile, mints one edition passport and opens the satellite entry.
  The canonical address list and positional root let a reader verify an indexed address. Each activation
  needs a separate transaction and proof of control of its unit key. Fixture addresses cover only
  public-list verification. No private keys or activations are produced by the comparison.
- **Experimental lot.** An ordered, domain-tagged tree commits to the serial and the rest of each row.
  The manifest binds the root, lot, issuer namespace and count. A valid inclusion proof ties a row to
  that manifest. Attesting the manifest digest through the existing wallet document satellite would
  provide a wallet-level document reference. It gives no per-unit passport or activation record. The
  experiment verifies a sample inclusion and detects a changed serial offline.

Gas per transaction and per unit, throughput, quota behavior, interruption costs, indexing and the
effect of storage providers require measured runs. Preserve the exact release, chain, block and
fixture inputs when recording those results.

## Measure the three paths on Localnet

The following command deploys ABI8 into a fresh isolated Hardhat session and submits synthetic
transactions using temporary accounts. Use a new output directory.

```sh
node localnet/deploy.mjs --deploy specifications-reference local-data/batch-benchmark \
  --authorize-local-transactions --benchmark
```

This run uses one B profile. For each size it mints individual digital passports, mints and opens
one limited edition, activates every unit with its locally generated key, and attests the digest of
a manifest committing to the same synthetic rows. It records receipt gas for each transaction and
elapsed time per group. Timing includes client work inside the measured group (including unit
signatures for activation), JSON-RPC processing and immediate Hardhat mining. It excludes fixture
preparation, deployment and profile registration. The latter is reported separately. Timings describe
sequential execution on this workstation and are unsuitable for estimating Polygon throughput.

Results from the 5 December 2026 Localnet run:

| Units | Individual mint gas | Edition mint + open gas | Activation gas | Lot attestation gas |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 646,413 | 822,122 | 77,498 | 125,435 |
| 100 | 59,511,072 | 822,122 | 8,698,034 | 125,435 |
| 1,000 | 595,109,844 | 822,122 | 91,046,452 | 125,435 |

At 1,000 rows this is about 595,110 gas per individual passport and 91,869 gas per
activated unit including the edition's fixed cost. The local client completed the individual
group in 9.4 s and the edition mint/open and activation groups in 10.9 s combined.
Quota exhaustion and interruption costs were outside this benchmark.

### Profile C quota and partial failure

```sh
node localnet/deploy.mjs --deploy specifications-reference local-data/quota-check \
  --authorize-local-transactions --check-quota
```

The check confirms 999 individual mints, rejects the malformed 1,000th row at preflight and
checks that the first 999 are still visible. It then submits the corrected row with the
same operation ID. At 1,000 confirmed mints it checks that a fresh operation is refused
with `EC(1)` and an exact replay returns `AlreadyCommitted`. The report preserves the
successful transaction hashes and records the rejected preflights separately. These rejections
are EVM calls without broadcast, so the report assigns them no paid gas. This exercises
the C quota within one quota bucket. It leaves the larger B quota and a bucket rollover open.
