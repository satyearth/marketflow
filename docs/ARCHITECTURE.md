# MarketFlow Architecture

## System Overview

MarketFlow uses a local-first two-tier architecture running entirely on the user's machine (`127.0.0.1` by default):

```text
Browser UI (React 19 + Vite + TypeScript SPA)
   │  REST (GET market/chain/futures/instruments/logos + CSRF-protected /api/config*)
   ▼
Local Node.js HTTP Server (server/index.mjs :8787)
   ├── Config & Key Custody   ──► server/configStore.mjs (server/data/config.enc.json + .config.key)
   ├── Collector & Caches     ──► 1m snapshots, 30s chains, 60s futures, session expiry ladders
   ├── Logo Service           ──► server/logos.mjs (public/brand/underlyings -> disk cache -> api.dharun.dev)
   └── Provider Adapters      ──► demo | recorded | archive | upstox | http
```

## Frontend Architecture (`src/`)

- **Routing & Shell:** `BrowserRouter` (`src/app/main.tsx`) + lazy-loaded route splitting (`src/app/App.tsx`) wrapped in `WorkspaceLayout` / `AppShell` (`src/components/layout/WorkspaceLayout.tsx`, `AppShell.tsx`).
- **9 Application Routes:**
  1. `/overview` — Index derivatives grid, directional breadth, build-up matrix, leaders, sector summary (`src/pages/overview/OverviewPage.tsx`)
  2. `/market-flow` — Individual-instrument fan chart (`FlowFanChart`), sector leadership, ranked flow tiles, table view, and detail drawer (`src/pages/market-flow/`)
  3. `/sectors` — Equity sector median ranking separating benchmark indices (`src/pages/sectors/SectorsPage.tsx`)
  4. `/option-chain` — Complete-chain analytics, sticky CE/Strike/PE table, 6 analytics charts and the Strategy Payoff Calculator chart (`src/pages/option-chain/`)
  5. `/futures` — Near/Next/Far scanner, basis, carry, rollover tracker, and candlestick charts (`src/pages/futures/`)
  6. `/open-interest` — Build-up scanner, 4-quadrant scatter, gainers/losers, and sector OI breakdown (`src/pages/open-interest/`)
  7. `/setup` — Broker-neutral onboarding (`Demo Mode` vs `Your Own API`), connection test, disconnect, and credential removal (`src/pages/setup/ApiSetupPage.tsx`)
  8. `/settings` — Density, number formatting (`Lakh/Cr` vs `K/M`), default filters, and local reset (`src/pages/settings/SettingsPage.tsx`)
  9. `/help` — Beginner-friendly searchable accordion covering installation, API setup, derivatives concepts, provenance, and troubleshooting (`src/pages/help/HelpPage.tsx`)
- **Design System:** Light-only Ledger Slate tokens (`#2563EB` accent, `#F8FAFC` background, `#FFFFFF` cards/sidebar, `#E2E8F0` borders, `#15803D` positive, `#B91C1C` negative) centralized in `src/styles/design-system.css` and `src/styles/analytics.css`.
- **Client Request Lifecycle:** `sharedFetch()` (`src/services/requestCache.ts`) deduplicates concurrent GET requests while isolating per-caller `AbortSignal`s; `saveConfig` / `deleteConfig` fire `orderflow:provider-changed` and clear request caches cleanly.

## Backend Architecture (`server/`)

- **Collector & On-Demand APIs (`server/index.mjs`):**
  - Background collector builds the nearest live expiry market file (`/api/market`, compact schema encoded via `server/marketFile.mjs`) across supported F&O instruments (`WORKERS = 8`) and stores 1-minute intraday snapshots under `server/data/<providerId>/<YYYY-MM-DD>/` for 15m/1h lookbacks.
  - On-demand endpoints serve `GET /api/chain/:symbol` (`30s` TTL cache keyed by `${u.exch}|${symbol}|${expiry}`) and `GET /api/futures` (`1–25` batched symbols) + `GET /api/futures/:symbol` (`60s` TTL cache keyed by `${u.exch}|${symbol}|${session}`).
  - When two exchanges list the same symbol, the instruments and market endpoints expose exchange-prefixed identifiers such as `NSE:ABC` and `BSE:ABC`. An ambiguous unqualified request cannot select an exchange. Exchange-qualified resolution (`findUnderlying(symbol, exch)` via `${u.exch}:${u.symbol}`) prevents same-symbol collisions between NSE and BSE derivatives.
  - `switchProvider(cfg)` increments `buildEpoch` to abort in-flight workers cleanly and clears `ladderCache`, `futuresCache`, and `chainCache`.
- **Dynamic Instrument Discovery:** On `init()`, providers may expose `instruments()` (`upstox`, `demo`, `recorded`, `archive`, optional `MF_HTTP_INSTRUMENTS`), falling back cleanly to `public/underlyings.json` and marking unavailable instruments `supported: false`.
- **Logo Resolution (`server/logos.mjs`):** Local-first resolution checks `public/brand/underlyings/manifest.json` -> `<dataDir>/logo-cache/` -> `https://api.dharun.dev` (4 concurrent workers, 15m negative cache, magic-byte & SVG active-content validation) -> crisp symbol monogram fallback.
- **Session Calendar (`src/domain/marketSession.ts`):** Shared between server and browser so IST timestamps (`UTC+05:30`), weekends, NSE holidays (mapped through 2027), Closing Auction (`15:40` post-`2026-08-03`), and expiry rollover cutoffs stay synchronized.

## Runtime Lifecycle (`scripts/install.mjs`, `scripts/launch.mjs`)

1. `install.mjs` verifies `Node.js >= 22.18.0` + `npm`, runs `npm ci`, builds `dist/`, and prepares `server/data/` without modifying existing `config.enc.json`.
2. `launch.mjs` checks runtime dependencies, cleans stale `.launcher.lock` files from dead PIDs, prevents duplicate instances via `/api/status` probing, falls back cleanly if `8787` is occupied, starts the local HTTP server, opens the user's browser, and removes `.launcher.lock` cleanly on `SIGINT`/`SIGTERM`.
