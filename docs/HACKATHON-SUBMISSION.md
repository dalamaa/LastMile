# Hackathon submission copy

## One-line description

LastMile is a manually invoked, transport-independent execution gateway for Solana perpetual traders when conventional internet access fails.

## Short description

Markets don't go offline when you do. LastMile provides alternative execution channels for manually authorized Solana perpetual actions: the browser proof signs a complete Phoenix transaction locally and sends only signed bytes through an isolated relay, while a second adapter accepts a strict SMS-style command and demonstrates bounded delegated execution against authentic Phoenix programs in LiteSVM. The relay never receives a production owner private key, does not make decisions, and never automatically closes positions.

## Evidence boundary

The working zero-cost execution proof is authentic Phoenix Eternal/Ember/Flight/Hawkeye program execution inside official Rise LiteSVM using synthetic fixture collateral. Mainnet market and position reads are separate public reads. Browser signing is genuine for the synthetic local wallet proof. SMS carrier delivery is simulated and clearly labeled; the demo does not claim a public mainnet trade.
