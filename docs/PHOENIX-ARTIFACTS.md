# Phoenix artifact provenance

The LiteSVM demo loads ELF/SBF binaries extracted from Solana mainnet upgradeable ProgramData accounts. `scripts/download-phoenix-artifacts.mjs` performs the extraction with a public Solana RPC and writes a SHA-256 manifest. The 45-byte upgradeable-loader account prefix is removed before LiteSVM loads the ELF.

Run:

```bash
npm run artifacts:download
npm run demo:local
```

The current validated program IDs are:

| SDK key | Program ID | ProgramData account |
| --- | --- | --- |
| `phoenixEternal` | `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` | `B5ayDaz9HegiNZqYeBtcFqfZBVSGwjB2CJgHshoSfMQg` |
| `ember` | `EMBERpYNE6ehWmXymZZS2kiFmCa9V5dp14e1iduM5qy` | `FMQDVS8VXVWiDDpLce8XBC7UyUqye4x6nFABARvoKkjS` |
| `flight` | `F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W` | `Do1Vzg6jQ8fGBA32n9NZ4XEjPz4F9H5TLyZUJZyhPk9Y` |
| `hawkeye` | `RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj` | `Gv1WgG864CQqF5vedJVbpnhpRpRbTW1A7SyARzSw9B4Y` |
| `flicker` | `FLickryJ5sBSyBRj7sSzMnsP93jvPxEqNKjvG49q9CEU` | `EEQUmgjpA756qT8yThPRTABSAcThnPhgXhqMKitkpT5V` |

The downloaded `manifest.json` records the RPC, byte lengths, deployment account provenance, loader deployment slot parsed from the 45-byte ProgramData header, and artifact hashes at the time of download. The current manifest records: Eternal `476706611`, Ember `395020704`, Flight `476744910`, Hawkeye `466314629`, and Flicker `471966393`. These values and hashes are refreshed by `npm run artifacts:download`.

The UI and receipts always label LiteSVM results as local. A LiteSVM signature is not a public-chain transaction signature.
