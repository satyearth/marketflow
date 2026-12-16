# AGENTS.md — AI Coding Agent Guide for MarketFlow

This repository hosts **MarketFlow** (created by **Satyarth Ranjan** on top of the publicly available, source-available **Order Flow** codebase by **Mr. Chartist** under PolyForm Noncommercial 1.0.0): a local-first, broker-neutral Indian equity and index F&O analytics workbench (`127.0.0.1` Node.js backend + React/TypeScript frontend).

## Architecture Overview
- **Frontend (`src/`):** Vite + React 19 + TypeScript SPA with 9 lazy-loaded routes (`Overview`, `Market Flow`, `Sectors`, `Option Chain`, `Futures`, `Open Interest`, `API Connection`, `Settings`, `Help`).
- **Backend (`server/`):** Plain ESM Node.js HTTP server (`server/index.mjs`) bound to `127.0.0.1:8787` by default. Handles AES-256-GCM local credential persistence (`server/configStore.mjs`), market collection & `/api/*` endpoints, on-demand option-chain & futures caching, and local-first company/index logo caching (`server/logos.mjs`).
- **Providers (`server/providers/`):** Pluggable adapters normalized to rupees, underlying units (shares, not lots), epoch ms, and IST `YYYY-MM-DD` dates: `demo`, `recorded`, `archive`, `upstox`, and configurable `http`.

## Essential Structure
```text
├── .github/workflows/ci.yml   # CI check pipeline
├── data/                      # Local user recorded/archive READMEs & instructions (market .json.gz excluded from distribution)
├── docs/                      # ARCHITECTURE.md, PROVIDERS.md, FINANCIAL_VALIDATION.md, SECURITY.md
├── examples/                  # Custom HTTP JSON bridge server & field-mapping examples
├── public/                    # underlyings.json, verified public/brand/underlyings/ assets, favicon.svg
├── scripts/                   # install.mjs, launch.mjs, dev.mjs, record-session.mjs, fetch-nse-archive.mjs, PostCSS plugins
├── server/                    # index.mjs, configStore.mjs, logos.mjs, marketFile.mjs, archive.mjs, checkProvider.mjs, providers/
├── src/                       # app/, components/{layout,ui}/, domain/, hooks/, pages/, services/, styles/, assets/
├── tests/                     # setupTests.ts, components/, domain/, pages/, server/
├── AGENTS.md                  # Primary coding-agent guidance (this file)
├── README.md                  # Primary user & installation documentation
├── LICENSE                    # PolyForm Noncommercial 1.0.0 license
├── NOTICE.md                  # Third-party attributions & font/logo/data notices
└── install.bat / start.bat / install.sh / start.sh
```

## Runtime & Commands
- **Requirement:** `Node.js >= 22.18.0` and `npm`. Keep `node_modules/`, `dist/`, `.env*`, and `server/data/` untracked.
- **Install / Build:** `npm ci` · `npm run setup` · `npm run build` (`tsc -b && vite build`)
- **Launch / Dev:** `npm run launch` (`--no-browser`, `--restart`, `--port=<n>`) · `npm run dev` · `npm run dev:recorded` · `npm run dev:archive`
- **Verify:** `npm run lint` · `npx tsc --noEmit` · `npm test` · `npm audit --audit-level=high` · `MF_PROVIDER=demo npm run check:provider`

## Mandatory Engineering & Financial Rules
1. **Preserve Working Functionality & Licensing:** Do not remove working analytics, `LICENSE`, or `NOTICE.md` third-party/upstream Order Flow attributions.
2. **Never Fabricate Market Data:** Never invent missing option quotes, futures candles, volumes, or Greeks. Never silently fall back to `demo` simulated data when a real provider fails or disconnects.
3. **Preserve Quantitative Precision & Honest Provenance:**
   - Keep up to 4 fractional decimal places for strikes/levels (`fmtLevel`, `levelText`)—never round strikes to integers.
   - Distinguish `live`, `delayed`, `recorded`, `reconstructed`, `simulated`, `stale`, `partial`, and `unavailable` data everywhere.
   - Keep `combineMonths()` rollover-aware, sort/deduplicate candles via `normaliseMonthCandles()`, evaluate `computePayoff()` across `[0, infinity)`, and sanitize CSV exports via `csvCell()`.
   - Label Black-Scholes Greeks, Max Pain, S/R levels, and Conviction checks accurately as analytical models/heuristics, not trading predictions.
4. **Exchange-Aware Instrument Identities:** Never key instruments or caches strictly by raw symbol when exchanges can collide—use `${exch}:${symbol}` / `findUnderlying(symbol, exch)`. Keep Index F&O (`NIFTY`, `BANKNIFTY`, `SENSEX`, etc.) strictly separate from `Nifty 50` constituent stocks.
5. **Credential & API Security:** Never store secrets in browser `localStorage`, URLs, logs, errors, or Git. Never instruct end users to paste broker tokens into an AI chat—guide them only to the local `/setup` UI. Preserve SSRF blocking, `parseSafeHeaders`, Host/Origin/CSRF checks, `redactErrorText`, and local AES-256-GCM encryption (`configStore.mjs`).
6. **UI & Branding Consistency:** Preserve **MarketFlow** branding, the light-only Ledger Slate design system (`#2563EB` accent, `#F8FAFC` background, `#FFFFFF` surfaces, `#E2E8F0` borders, zero dark mode), shared layout primitives (`WorkspaceLayout`, `SymbolMark`), and the individual-instrument Market Flow fan chart.
7. **Discipline & Verification:** Read relevant modules before editing, avoid unnecessary npm dependencies, run relevant unit/integration/build checks after edits, and document verified status vs blockers honestly.

## Known External Constraints
- **Live Broker Verification:** Live `upstox` execution requires user-supplied `UPSTOX_ACCESS_TOKEN` (currently verified against mocked v2/v3 contract fixtures). Non-implemented broker adapters are catalogued read-only in `server/providers/registry.mjs`.
- **POSIX Scripts:** `install.sh` and `start.sh` follow strict POSIX `sh` syntax with LF line endings and await live testing on physical macOS/Linux hosts (Windows execution is live-verified).
- **Local Key Custody:** Encrypted credentials (`config.enc.json`) and key material (`.config.key`) live on the user's filesystem under OS ACLs; malware running under the same OS user account could access both.
