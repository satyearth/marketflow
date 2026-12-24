# MarketFlow

MarketFlow runs on your computer and helps you explore Indian stock and index futures and options (F&O). Try it with simulated prices or connect a compatible market data service.

## What you can do

- See which stocks and sectors are moving, then follow individual prices on the Market Flow chart.
- Compare option prices across strikes and expiries and explore strategy payoffs.
- Track futures contracts and open interest (the number of outstanding positions). Export tables as CSV files.

## Screenshots

*All screenshots below show MarketFlow running locally with simulated Demo Mode data.*

### Market Overview
![MarketFlow Overview page showing market direction breadth, futures open interest build-up counts, and major index derivatives cards including NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTYNXT50, and SENSEX](docs/screenshots/market-overview.png)

### Market Flow
![MarketFlow Market Flow page displaying the intraday 1-hour fan chart across 208 F&O stock futures paths with bullish, rangebound, and bearish trajectories, OI build-up counts, and ranked movers](docs/screenshots/market-flow.png)

### Sectors
![MarketFlow Sectors page comparing median F&O sector price and OI positioning across 23 equity sectors alongside the constituent stock breakdown for Capital Markets](docs/screenshots/sectors.png)

### Option Chain
![MarketFlow Option Chain page for NIFTY showing PCR, total call and put OI, heuristic max pain, OI support and resistance, ATM straddle implied move, mean IV, and the strikes heatmap table](docs/screenshots/option-chain.png)

### Futures
![MarketFlow Futures page showing the NIFTY near-month futures intraday chart with spot reference line, multi-month OI and rollover distribution with basis and annualized carry, and the contracts table](docs/screenshots/futures.png)

### Open Interest
![MarketFlow Open Interest page showing build-up summary counts, a price change versus OI change quadrant scatter plot across 217 underlyings, and the build-up distribution chart](docs/screenshots/open-interest.png)

## What you need

Windows, macOS or Linux, a modern browser, and an internet connection for installation. MarketFlow needs [Node.js](https://nodejs.org/) 22.18.0 or newer with npm, which comes with Node.js.

## Install with AI (recommended for beginners)

Open an AI coding assistant that can run commands on your computer. Copy and paste this prompt.

> Clone https://github.com/satyearth/project-marketflow.git, read README.md and AGENTS.md, detect my operating system, verify prerequisites, install MarketFlow, start the application, and open it in my browser. Help me select Demo Mode or connect my own compatible API. Do not ask me to share API credentials in chat. Ask before installing system-level software.

## Install manually

1. Install the current **LTS** version of [Node.js](https://nodejs.org/) if needed.
2. [Download MarketFlow as a ZIP](https://github.com/satyearth/project-marketflow/archive/refs/heads/main.zip) and extract it. Open the folder containing `README.md`.
3. Follow the instructions for your system.

- **Windows** — Double-click `install.bat`. Wait for "Installation complete!" and press a key.
- **macOS or Linux** — Open Terminal in that folder and run `sh install.sh`. On macOS you can type `cd` followed by a space, drag the folder into Terminal and press Return first.

## Start MarketFlow

- **Windows** — Double-click `start.bat`.
- **macOS or Linux** — Open Terminal in the same folder and run `sh start.sh`.

Keep the window open while you use MarketFlow. Your browser should open automatically. To stop, press **Ctrl+C** in the launcher window. Next time, just repeat the start step.

## Demo Mode

On first launch, select **Start Demo** on the **API Connection** page. Prices are simulated. No API key or broker account is required.

## Your Own API

Go to **API Connection → Your Own API → Configure API**. Select **Daily Access Token** for Upstox or **Custom HTTP / JSON Feed** for a compatible service. Enter credentials only in the local form. Never share them in chat.

Select **Test Connection**, then **Save & Connect** after a successful test.

## Troubleshooting

- **Browser didn't open?** Copy the address shown in the launcher into your browser. It's usually http://127.0.0.1:8787/.
- **Installation failed?** Check your internet connection and Node.js version. Open a fresh window and run the installer again.
- **Token expired?** Enter a new token in **API Connection**, test and save again.

## Privacy and local data

Display preferences stay in your browser. MarketFlow keeps encrypted credentials and their key in `server/data/`. Keep that folder private. Anyone with access to both files could read your credentials. Disconnecting keeps them saved. Use **Delete saved credentials** to remove them.

Your selected provider receives data requests. Missing logos may be fetched from `api.dharun.dev` without broker credentials.

## Known limitations

Broker support, coverage, delays and fees depend on the provider. Check the source and timestamp before using a chart. Upstox tests use mock responses. The macOS and Linux scripts still need testing on those systems.

## License and disclaimer

MarketFlow © 2026 Satyarth Ranjan is based on **Order Flow** by Mr. Chartist. Required Notice: Copyright (c) 2026 Mr. Chartist (https://mrchartist.com)

[PolyForm Noncommercial 1.0.0](LICENSE) applies. Commercial use requires a separate licence from Mr. Chartist. See [third-party notices](NOTICE.md).

For education only. Charts and estimates do not predict returns or provide financial advice.
