# ODP Playground

<p align="center"><img src="https://raw.githubusercontent.com/object-digital-passport/design-kit/a72e506b0c89c1cbc6474db59439c172b122c91d/brand/odp-mark-black.png" width="180" alt="ODP — original white mark on black"></p>

[Explore scenarios](scenarios/README.md) · [Partner onboarding](docs/ONBOARDING.md) · [ODP overview](https://github.com/object-digital-passport)

A partner-facing sandbox for exploring how Object Digital Passport can fit real-world workflows: brands, universities, repair services, artists, museums and other organizations.

This is a public repository. Partner data and credentials must never be committed. Run the wallet-free batch demo locally with Node.js 22 or newer and `npm start`. The isolated Localnet walkthrough is `npm run localnet` (see [localnet/README.md](localnet/README.md)); research procedure is in [tests/RUNBOOK.md](tests/RUNBOOK.md).

## Start here

- [Wallet-free batch walkthrough](web/README.md)
- [0.8 validation backlog](tests/0.8-validation-backlog.md) — all current technical test tracks and linked issues.
- [Partner onboarding](docs/ONBOARDING.md)
- [Network and deployment isolation](docs/ENVIRONMENTS.md)
- [Controlled Mainnet pilots](docs/MAINNET_PILOT.md)
- [Scenarios](scenarios/README.md)
- [Pilot template](pilots/TEMPLATE.md)
- [Feedback template](feedback/TEMPLATE.md)

Core protocol development belongs in [Specifications](https://github.com/object-digital-passport/specifications). Market and technology research belongs in [Research](https://github.com/object-digital-passport/research). This repository consumes explicitly pinned experimental versions; it does not fork the protocol.

The intended experience is a guided demo without a wallet, then a technical sandbox (Localnet/Amoy), then an approved Mainnet pilot with actual fees and optional sponsorship. The demo must never imply a simulated result was registered on-chain.
