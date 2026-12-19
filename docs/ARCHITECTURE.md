# MarketFlow architecture

## Runtime

The installer (`scripts/install.mjs`) checks Node and npm, installs locked dependencies, builds the React app and creates `server/data/`. Re-running it preserves saved configuration.

`scripts/launch.mjs` serves `dist/` and the API together on loopback. It checks `.launcher.lock` and `/api/status`, reuses a running instance and searches for a free port if 8787 is occupied. Restart validates the instance ID and PID before requesting shutdown. Ctrl+C closes the server and removes its lock.

## Browser

`src/app/App.tsx` loads nine routes through React Router. The root redirects to `/overview`. Without a configured provider, market pages redirect to `/setup`.

| Routes | Responsibility |
| --- | --- |
| `/overview`, `/market-flow`, `/sectors` | Breadth, instrument trajectories and equity sector rankings |
| `/option-chain`, `/futures`, `/open-interest` | Contracts, expiry payoff, rollover and positioning |
| `/setup`, `/settings`, `/help` | Provider management, local preferences and guidance |

Shared layout lives in `src/components/layout/` and theme tokens in `src/styles/design-system.css`. Market Flow renders `MarketFlowWorkspace`. Only the board regression suite imports the older board in `legacy/`.

`src/services/requestCache.ts` shares concurrent reads while allowing each caller to cancel. Configuration changes trigger `orderflow:provider-changed` and refresh the instrument list.

## Server

`server/index.mjs` initializes the [provider](PROVIDERS.md), discovers instruments and uses `public/underlyings.json` as a reference list. An instrument can be listed but unsupported. Resolve ambiguous symbols by exchange, for example `NSE:ABC`.

- Eight workers collect nearest-expiry snapshots for `/api/market`. The compact format lives in `server/marketFile.mjs`. Minute snapshots go under `server/data/<provider>/<date>/` by default.
- `/api/chain/:symbol` caches by exchange, symbol and expiry for 30 seconds. `/api/futures/:symbol` caches by exchange, symbol and session for 60 seconds. `/api/futures` accepts batches of up to 25 symbols.
- Switching providers invalidates in-flight builds and clears expiry, chain and futures caches.
- The browser and server share IST session boundaries in `src/domain/marketSession.ts`. Review exchange calendars annually. The 2027 holiday entries are provisional.
- See [security](SECURITY.md) for configuration and logo handling and [financial validation](FINANCIAL_VALIDATION.md) for calculations.
