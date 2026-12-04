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
