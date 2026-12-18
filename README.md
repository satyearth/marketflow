# MarketFlow

A free, publicly available, source-available, noncommercial, educational, and locally installed Indian index and stock F&O analytics application developed by **Satyarth Ranjan** upon the original **Order Flow** software by **Mr. Chartist** (under the PolyForm Noncommercial License 1.0.0—not unrestricted open-source software). MarketFlow runs locally on `127.0.0.1` with **no MarketFlow subscription** and works with **Demo Mode** or your own compatible broker/market-data API connection *(external broker API or exchange data charges may apply independently)*.

---

## Features

- **Overview:** Index summary cards (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `NIFTYNXT50`, `SENSEX`, `BANKEX`, and provider-supported indices), market direction breadth, build-up summary, OI/price leaders, and sector performance at a glance.
- **Market Flow:** Individual-instrument intraday trajectory fan chart with a previous-close baseline and observed minute closes with timeframe controls (`Day`, `1h`, `15m`), exchange/universe filters (`All Exchanges` / `NSE` / `BSE`, `All` / `Stocks` / `Indices` / `Nifty 50`), sector leadership, hover/pin inspection drawer, accumulation zone, conviction checks, and Flow/Table views.
- **Sectors:** Median equity sector price and OI positioning cleanly separated from benchmark index derivatives, sortable constituent drilldowns, and symmetric zero-centered diverging bars.
- **Option Chain:** Calls (CE) / Strike / Puts (PE) layout with dynamic F&O instrument search, company/index logos, multi-expiry selector, ATM centering, column visibility controls, OI heatmap, OI/volume PCR, Max Pain, S/R levels, IV & Greeks (provider-supplied or explicit Black-Scholes estimates), 6 chain charts and a multi-leg Strategy Payoff Calculator.
- **Futures Analytics:** Searchable/sortable Near/Next/Far contract scanner, futures basis & annualized carry, DTE, rollover-aware multi-month OI aggregation, and intraday/daily candlestick & rollover charts.
- **Open Interest Analytics:** Full build-up classification (`Long Build-up`, `Short Build-up`, `Short Covering`, `Long Unwinding`, `Neutral`, `Insufficient data`), 4-quadrant scatter plot, OI gainers/losers, and sector breakdowns.
- **Local API Configuration:** Guided **API Connection** page (`/setup`) supporting **Demo Mode** (no credentials required) or **Your Own API** (test, save, disconnect, update, or delete local credentials without editing source files).
- **CSV Exports & Local Preferences:** Formula-safe CSV exports across Option Chain, Futures, and Open Interest tables, plus persistent local table density, unit notation (`Lakh/Cr` vs `K/M`), auto-refresh, and default market preferences.

---

## Quick Start

### System Requirements
- **Node.js `22.18.0` or newer** (LTS recommended from [nodejs.org](https://nodejs.org/)) and **npm**
- Modern web browser (Microsoft Edge, Chrome, Firefox, or Safari)
- Verified live on **Windows (`win32 x64`)**; POSIX scripts (`install.sh` / `start.sh`) target **macOS and Linux** (not yet live-executed on macOS/Linux hosts in this release).

### Get the source

Open [MarketFlow on GitHub](https://github.com/satyearth/marketflow), choose **Code → Download ZIP**, and extract the ZIP. Alternatively, clone the repository with Git.

```sh
git clone https://github.com/satyearth/marketflow.git
cd marketflow
```

Run the installer from the project folder using the instructions for your operating system.

### Windows
1. Double-click **`install.bat`** once to install dependencies (`npm ci`) and build MarketFlow.
2. Double-click **`start.bat`** anytime to start the local server and open MarketFlow in your browser (`http://127.0.0.1:8787/`).

### macOS & Linux
```sh
chmod +x install.sh start.sh
./install.sh
./start.sh
```

### Cross-Platform npm Commands
```bash
npm run setup     # verify Node/npm, run npm ci, build dist/
npm run launch    # start server on http://127.0.0.1:8787 and open browser
```
Stop the local server anytime by pressing `Ctrl+C` or closing the launcher terminal window. On first run with no configured provider, MarketFlow opens **API Connection** (`/setup`) automatically so you can choose **Demo Mode** or configure your own API.

---

## Install With AI

Copy this prompt into your AI coding assistant.

> Clone MarketFlow from https://github.com/satyearth/marketflow into a suitable local folder. Read `README.md` and `AGENTS.md`. Detect my operating system, verify prerequisites, run the appropriate installation script, build the application, and start the local launcher. Open MarketFlow in my browser and explain how to select Demo Mode or connect my own compatible API. Do not request my API credentials in chat. Do not modify the application source code unless necessary to resolve a verified installation problem. Do not install system-level software without my permission.

*Important: Never paste broker API keys or access tokens into any AI chat. Enter them only inside MarketFlow's local browser setup form at `http://127.0.0.1:8787/setup`.*

---

## Data Sources

MarketFlow presents two primary user-facing choices on **API Connection**:
1. **Demo Mode:** Generates deterministic simulated Indian F&O prices, futures candles, and Black-Scholes option chains locally with zero credentials.
2. **Your Own API:** Connects compatible adapters (`upstox` v2/v3 token profile or configurable Custom HTTP / JSON bridge with field mapping).

External broker support depends strictly on implemented adapters and documented exchange data contracts—MarketFlow does not claim universal compatibility across unimplemented brokers, and **independent broker/vendor API fees or data subscriptions may apply**. For personal offline replay on your own machine, MarketFlow also preserves **Recorded Session** (`data/recorded/`) and **NSE EOD Archive** (`data/archive/`) workflows (`npm run fetch:nse`, `npm run record`), which are excluded from public distribution due to exchange/vendor terms. Check the source and timestamps before interpreting a reading. Custom HTTP provenance depends on the feed setting. See [`docs/PROVIDERS.md`](docs/PROVIDERS.md) for adapter details and [`server/providers/registry.mjs`](server/providers/registry.mjs) for evaluated broker specifications.

---

## Privacy & Security

- **Localhost by Default:** The launcher binds to `127.0.0.1`, enforces Host/Origin/CSRF checks on configuration endpoints, and sends no analytics or telemetry.
- **Credential Storage:** Saved API credentials are encrypted locally on disk using AES-256-GCM (`server/data/config.enc.json` + `.config.key` with owner-only `0o600` POSIX permissions), never stored in browser `localStorage`, never logged, and never returned by API endpoints.
- **External Requests:** MarketFlow sends credentials only to the configured data provider. It can fetch missing logos from `https://api.dharun.dev` and cache them locally without sending broker tokens. Set `MF_LOGO_REMOTE=0` to disable remote logo lookups.
- **Local Custody Limitation:** Both `config.enc.json` and `.config.key` reside on your own user account on disk to protect against accidental file exposure; malware running under your same OS user account could access local files. See [`docs/SECURITY.md`](docs/SECURITY.md).

---

## Updating

To update an existing installation without losing saved credentials or workspace state:
1. Pull or download the updated code (`git pull`).
2. Re-run **`install.bat`** (Windows), **`./install.sh`** (macOS/Linux), or **`npm run setup`**.

Your local `server/data/` configuration and cached logo assets remain preserved across updates and restarts.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Node.js 22.18 or newer is required` | Install Node.js 22 LTS from [nodejs.org](https://nodejs.org/), open a new terminal, and run the installer again. |
| Port `8787` already in use | The launcher detects a running MarketFlow instance automatically or falls back to the next free localhost port (`8788+`). Use `npm run launch -- --restart` to restart cleanly. |
| `401 / Token expired` after connecting API | Most Indian broker OAuth tokens expire daily. Open **API Connection** (`/setup`), paste a fresh read-only access token, click **Test Connection**, and save. |
| Missing `dist/` or stale UI | Run `npm run build` (or re-run `install.bat` / `./install.sh`). |
| Firewall / proxy blocks `npm ci` | Configure your system npm proxy before running `npm run setup`, or check network access to the npm registry. |

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System design, routes, caching, logo service, and lifecycle
- [`docs/PROVIDERS.md`](docs/PROVIDERS.md) — Provider contracts, custom HTTP JSON mapping, rate limits, and adapter guide
- [`docs/FINANCIAL_VALIDATION.md`](docs/FINANCIAL_VALIDATION.md) — Verified mathematical formulas, Black-Scholes assumptions, payoff bounds, and caveats
- [`docs/SECURITY.md`](docs/SECURITY.md) — Local encryption, SSRF/CSRF/Host protections, threat model, and reporting
- [`AGENTS.md`](AGENTS.md) — Repository instructions for AI coding agents

---

## License & Attribution

MarketFlow is **publicly available, source-available software** licensed under the **PolyForm Noncommercial License 1.0.0** ([`LICENSE`](LICENSE)). It is free for permitted personal, educational, and non-commercial use with zero MarketFlow subscription; commercial use requires a separate licence from [Mr. Chartist](https://mrchartist.com).

- **MarketFlow** (UI/UX redesign, multi-page F&O analytics, security hardening, installer/launcher, documentation): Copyright &copy; 2026 **Satyarth Ranjan**.
- **Original Base Code ("Order Flow"):** Copyright &copy; 2026 **Mr. Chartist** (`https://mrchartist.com`).
- **Third-Party Assets & Exclusions:** Wikimedia logos with documented Public Domain, `CC0`, `CC BY 4.0`, `CC BY-SA 3.0`, or `CC BY-SA 4.0` status (`73` files in `public/brand/underlyings/`), SIL Open Font License 1.1 fonts, and MIT libraries are redistributed; Wikipedia "Fair use" logos, corporate website-scraped icons, and exchange/vendor market-data `.json.gz` files are excluded from public distribution (see [`NOTICE.md`](NOTICE.md)).

## Disclaimer

MarketFlow is an analytical and educational market-data visualizer. Indicators such as Build-up classifications, Put-Call Ratio, Max Pain, Support/Resistance levels, IV Skew, Conviction checks, and reconstructed/simulated series are heuristic analytical tools and historical/mathematical models—not financial advice or guaranteed market predictions.

## Verification Status

- **Windows (`win32 x64`):** Fresh clean-room installation, `npm ci`, production build, launcher startup/restart/shutdown, encrypted config persistence, and Microsoft Edge CDP 9-route inspection verified.
- **macOS & Linux (`install.sh` / `start.sh`):** POSIX `sh` syntax with LF line endings inspected statically; not live-tested on physical macOS/Linux hosts in this environment.
- **Demo & Synthetic Fixtures:** `demo` mode (`server/checkProvider.mjs`), `recorded` (`tests/server/recorded.test.ts` synthetic replay fixtures), and `archive` (`tests/server/archive.test.ts` synthetic Bhavcopy fixtures) all pass contract checks without redistributing proprietary exchange datasets.
- **Upstox & Custom HTTP Adapters:** Verified against mocked API contracts and SSRF/security test suites; live `upstox` execution requires a user-supplied `UPSTOX_ACCESS_TOKEN`.
