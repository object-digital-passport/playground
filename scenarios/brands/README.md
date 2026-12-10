# Brands and merchandise

Status: executable issuer-namespace demo and Localnet batch-model benchmark. Physical label testing is pending.

Participants: Independent brands. Goal: Edition issuance and individual unit identification.

## Walkthrough

Import [the issuer-namespace example](issuer-namespaces.json) and the [shared synthetic report](../../fixtures/demo-report.txt) in the [wallet-free demo](../../web/README.md). Rows sharing a serial across issuers or lots remain distinct. The fourth row repeats the first issuer, lot and serial and is excluded. The three unique rows should have matching attachment digests.

Reproduce the [Localnet comparison](../../integrations/BATCH_COMPARISON.md) for individual passports, editions and lot commitments. For physical acceptance, print synthetic QR labels, verify an instance and try duplicate and invalid keys.

Start in demo mode, repeat with a pinned compatible test deployment, then evaluate whether an approved Mainnet pilot adds useful evidence. Unsupported operations are recorded as protocol gaps, not faked as on-chain successes.

## Acceptance and limitations

Record successful/failed steps, document integrity, correct environment identification, onboarding time and observed cost where applicable. Edition activation is not ownership; test clone and transfer threats.

Use `../../pilots/TEMPLATE.md` and `../../feedback/TEMPLATE.md` for results.
