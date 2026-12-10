# Research runbook

How to run one validation experiment from the [0.8 backlog](0.8-validation-backlog.md). Synthetic data only. Nothing here writes to a public chain.

## What can run today

| Track | Today | Why |
|---|---|---|
| [#6](https://github.com/object-digital-passport/playground/issues/6) batches, history | Partly | 0.7 batch rows run in the demo and on Localnet. EPCIS, GS1 and camera scanning are not built. |
| [#1](https://github.com/object-digital-passport/playground/issues/1), [#5](https://github.com/object-digital-passport/playground/issues/5), [#7](https://github.com/object-digital-passport/playground/issues/7) | No | Needs experimental 0.8 contracts from Specifications. |
| [#3](https://github.com/object-digital-passport/playground/issues/3) | No | Needs a two-wallet scenario on one registry. Not written yet. |
| [#4](https://github.com/object-digital-passport/playground/issues/4) | Blocked | Needs sacrificial NFC tags and a separate approval for irreversible writes. |

For the "No" tracks the work today is preparation: write the question, the acceptance criteria and the threat model, then ask Specifications for an experimental generation.

## Steps for one experiment

1. **Question.** One sentence, e.g. "Can an account issue under another brand's namespace?" Write what counts as Pass and what counts as Fail before running anything.
2. **Baseline.** Reproduce the same behaviour on 0.7 so a change has something to be compared with.
3. **Environments in order.** Demo, then Localnet, then Amoy. Amoy only after the maintainer separately authorizes it. Never mix environments in one run.
4. **Positive and negative runs.** Negative: wrong environment or generation, tampered report, repeated submission, unavailable node, missing permission.
5. **Record.** Exact commands, expected and observed result, environment, generation ID, date, artifact paths. Use the record below.
6. **Status.** Not run, Pass, Fail, Blocked or Inconclusive. A plan alone never changes a status.
7. **Report.** Add the record to the linked issue. Protocol decisions go to Specifications, research findings to Research. The maintainer approves anything normative.

## Setup (once)

```sh
git clone https://github.com/object-digital-passport/specifications.git specifications-reference
git -C specifications-reference switch --detach 664455e981ccbbb62859ea5f78495fee316e32b5
npm ci --prefix specifications-reference/chain --ignore-scripts
npm ci --ignore-scripts
node localnet/verify-inputs.mjs specifications-reference
```

## Commands

| Goal | Command |
|---|---|
| Wallet-free demo | `npm start`, then open http://127.0.0.1:4173/ |
| Isolated chain with two passports and the review page | `npm run localnet` |
| Demo and browser tests | `npm test` and `npm run test:browser` |
| Full Localnet suite | `ODP_SPECIFICATIONS="$PWD/specifications-reference" npm run test:localnet-preflight` |

## Record template

```text
Track / issue:
Question:
Pass criteria / Fail criteria:
Environment, generation ID, Specifications revision:
Date and who ran it:
Commands (exact):
Expected:
Observed:
Negative checks run:
Artifacts (paths, hashes):
Cost or latency, if relevant:
Residual risk:
Status: Not run | Pass | Fail | Blocked | Inconclusive
```

No email addresses, personal wallet links, secrets or unredacted screenshots. For pilot participants use `../feedback/TEMPLATE.md`.
