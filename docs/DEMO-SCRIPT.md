# Three-minute demo script

1. Open the workspace and point out the `LOCAL AUTHENTIC DEMO` badge. Refresh the market to show the separate Phoenix mainnet public read.
2. Execute `Long 1 SOL` at a protected price. Show the receipt's local execution ID, logs, and the position changing from flat to `100` base lots.
3. Reduce `0.4 SOL`, then close the remaining `0.6 SOL`. Call out that this is real Phoenix instruction execution in LiteSVM, not a mock exchange and not mainnet.
4. Run `Sign bytes in this browser`. Point out the unsigned message hash, synthetic `taker1` signer, and complete transaction size. Show the tampered signature rejection, the authentic local position change, the duplicate retry result and the recovered receipt.
5. Open SMS ingress. Send the prefilled command. The same gateway validates action, quantity, price, auth token and expiry, then creates a one-use Phoenix permission and sends a delegated market order.
6. Run the exhausted-permission test. Show the first delegated execution and the second identical instruction rejected by Phoenix.
7. Open Evidence. Show the four program IDs, the artifact manifest, the signer boundary, and the disabled-by-default mainnet courier switch.

If asked about the internet outage claim: this build proves the execution and authorization architecture at zero cost. Carrier delivery is an adapter boundary and is intentionally represented by the interactive ingress demo because no paid SMS gateway is used.

For the measured network evidence, run `npm run validate:browser`. It launches an isolated headless Chrome target and applies CDP throttling locally; it does not change system or VPS networking. See [browser validation](BROWSER-VALIDATION.md) for body-byte versus encoded-transfer accounting.
