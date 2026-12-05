# Private NFC seal (.odpseal) — experimental workflow

Status: proposed, not implemented or deployed. Added 2026-12-05. No real tags tested by this document.

Source proposal pinned to [specifications commit 099ee75](https://github.com/object-digital-passport/specifications/blob/099ee75f14cf9cf60180c1836bada32977c0fa77/docs/PRIVATE_NFC_ODPSEAL.md). Development branch: development/0.8. Track research [#119](https://github.com/object-digital-passport/specifications/issues/119). No approved experimental ABI, SDK or registry deployment exists for this scenario yet; record actual values before any chain-connected test. Do not mix with deployed 0.7 or treat legacy public-key anchors as private.

## Goal

Demonstrate affordable NTAG 424 DNA TagTamper stickers for private, server-independent live authentication. Public .odpass contains an NFC anchor with a random pre-mint sealId, UID and key commitment, not an AES key. Encrypted .odpseal carries the dedicated verification key and final passport/registry context. Admin credentials stay in separate protected recovery. The holder can authenticate live hardware without publishing keys; anyone with the same secret can impersonate it. No independent proof of presence at mint or legal ownership is claimed.

## Phase A — wallet-free synthetic demo

1. Use a synthetic artwork and synthetic passport, explicit MOCK mode; no real person or partner data.
2. Generate ephemeral random fixture key and sealId locally; show redacted anchor and commitment. Do not store actual secrets in this public repository.
3. Simulate pre-mint inspection, consent, recovery preparation, personalization and live check. Label simulated hardware outcomes prominently.
4. Simulate a receipt with assigned ID; demonstrate why the pre-mint commitment cannot contain that future ID.
5. Export public .odpass and encrypted .odpseal separately; inspect public export for leaks.
6. Reimport using a generated recovery passphrase; compare commitment and context; demonstrate simulated fresh authenticated read, tamper status, and independent passport registration state. Wrong file/password or missing credential must not report NFC success.
7. Re-encrypt companion and show unchanged commitment; show previous copies remain valid. No upload or server verification.

## Phase B — format, cryptography and integration

- Implement test harness for profile odp-ntag424-ev2-private-v1 following pinned proposal. Generate reproducible known-answer vectors with publicly labelled non-production cryptographic test inputs only; never use those on real tags. Cross-check at least two independent implementations.
- Negative vectors: modified header, ciphertext/tag, unknown algorithm/version, oversized JSON, duplicate keys, wrong passphrase, wrong generation/issuer/dataHash/passportId/UID/sealId/key, mismatched commitment, accidental secret in public export/log/telemetry.
- Test file import/export and explicit consent; local Keychain isolation and encrypted backup/restore; no admin keys in companion. Verify no real secrets in fixtures, screenshots or logs.
- Define and review schema/contract effects in Specifications, not here. Pin exact spec commit, ABI, SDK, chainId, registry/satellite addresses and test wallet policy before chain-connected Localnet/Amoy runs. Wallet-free demo does not require these. Reject mismatches and mainnet. No deployment or transaction authorized by this document.

## Phase C — physical hardware, iPhone first

Requires separate approval for destructive writes, disposable genuine NTAG 424 DNA TagTamper labels, correct adhesive/loop construction, compatible iPhone with NFC-capable build, and encrypted recovery journal. Read official NXP datasheet and AN12196. Identify exact chip revision and test access matrix before irreversible steps; no production keys or object labels.

| ID | Test | Expected evidence |
|---|---|---|
| H01 | Read model, real UID, originality signature and file rights | Actual hardware identified; no writes |
| H02 | UID-bound consent and backup before mutation | Cancellation leaves tag unchanged; recovery decrypts |
| H03 | Provision random independent keys and check permissions | Fresh key-1 EV2 auth; key-1 cannot write/admin; no default keys remain |
| H04 | Protected pre-mint binding and authenticated intact status | UID and sealId match; secure messaging verified |
| H05 | Close NFC session, mock mint then finalize carrier | Same tag, actual receipt context, no network in NFC session |
| H06 | Lock carrier and attempt authorized negative writes | Actual file rights prevent rewrite; CC alone insufficient |
| H07 | Copy only public UID/NDEF to controlled test emulator | Fresh authentication rejects without secret |
| H08 | Replay a previously observed session in lab | Fresh challenge rejects |
| H09 | Inspect open and reclosed loop on disposable tag | Authenticated historical opening distinguished; unknown never intact |
| H10 | Remove label using intended mounting construction | Detection or unreadability recorded; do not infer tamper from unreadability alone |
| H11 | Interrupt each provisioning/finalization step | No blind retries; journal-based recovery or safe failure; no duplicate mint |
| H12 | Restore encrypted backup and import companion on another device | Correct key context, fresh local auth; old holder still can authenticate |
| H13 | Simulate with known test verification key | Demonstrate symmetric key-holder impersonation limitation |
| H14 | Missing key / offline / wrong passport | Separate truthful status, no false global authenticity or fresh-chain claim |

Record each as NOT RUN, PASS, FAIL, BLOCKED or SIMULATED with device, software commit, tag revision, timestamp, redacted observations and evidence. Only PASS from actual hardware counts toward hardware gate. Never publish APDU traces containing secrets or partner data. Report vulnerabilities through private security channel.

## Acceptance and handoff

Before considering a normative 0.8 profile: format vectors pass, implementation audit complete, repeated H01–H14 hardware tests documented, physical anti-transfer limits understood, recovery verified and UI labels reviewed. Core contract changes go through Specifications. No real deployment, transaction, partner data or stable-release claim follows from this proposal. Follow [environment isolation](../../docs/ENVIRONMENTS.md) and [repository agent instructions](../../AGENTS.md).
