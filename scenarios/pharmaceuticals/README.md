# Pharmaceuticals

Status: [local synthetic demo](../../web/README.md).

Participants: Manufacturers. Goal: Supplemental batch and unit traceability.

## Walkthrough

Load the [synthetic batch and mock report](../../web/README.md). In a copy of the JSON fixture, change one expiry date to yesterday in UTC and load the copy with the original report. The row should show the stated expiry has passed alongside a matching SHA-256. The stated date is inclusive through the end of its UTC day. Check the exported `expiryAdvisory` for the status and the UTC date used to evaluate it. Registration and claimant identity remain unchecked in the demo.

For physical work, exercise duplicate scan signals using synthetic labels only.

Start in demo mode, repeat with a pinned compatible test deployment, then evaluate whether an approved Mainnet pilot adds useful evidence. Unsupported operations are recorded as protocol gaps, not faked as on-chain successes.

## Acceptance and limitations

Record successful/failed steps, document integrity, correct environment identification, onboarding time and observed cost where applicable. No regulatory substitute; use synthetic data and verify jurisdiction-specific requirements.

Use `../../pilots/TEMPLATE.md` and `../../feedback/TEMPLATE.md` for results.
