# MarketFlow agent guide

## Install and run

- Detect the OS. Check Node.js 22.18.0 or newer and npm with `node scripts/install.mjs --check`. Ask before installing system software.
- Run `npm run setup` from the project root. It runs `npm ci`, builds `dist/` and creates `server/data/`. The OS wrappers are in [README.md](README.md).
- Run `npm run launch` and use the printed loopback URL (default port 8787). Options after `--` include `--no-browser`, `--restart` and `--port=8788`. Stop with Ctrl+C.
- Guide first-time users to **Start Demo** or **Configure API** at `/setup`. Never request tokens in chat. Use a temporary `MF_DATA_DIR` for isolated checks.
- For development, `npm run dev` starts Vite and the API together.

## Maintain safely

- Read relevant modules before editing. [Architecture](docs/ARCHITECTURE.md) covers React routes, the Node server and caches. Preserve the light-only Ledger Slate theme, WorkspaceLayout, SymbolMark and individual Market Flow fan chart.
- Keep [provider contracts](docs/PROVIDERS.md) in rupees, underlying units, epoch milliseconds and IST dates. Use exchange-qualified identities and `findUnderlying(symbol, exch)`. Separate index derivatives from Nifty 50 stocks.
- Never invent missing quotes, candles, volumes or Greeks or silently substitute demo data. Distinguish live, delayed, recorded, reconstructed, simulated, stale, partial and unavailable readings. Label models and heuristics explicitly.
- Preserve four-decimal level precision, rollover-aware `combineMonths()`, sorted deduplicated `normaliseMonthCandles()`, full-domain payoff and safe `csvCell()` exports. See [financial validation](docs/FINANCIAL_VALIDATION.md).
- Preserve [security controls](docs/SECURITY.md), including Host, Origin, CSRF, SSRF, `parseSafeHeaders`, `redactErrorText` and AES-256-GCM. Keep secrets out of browser storage, URLs, logs, errors and Git.
- Protect local data, keys, recordings and environment files. Keep generated output untracked. Avoid unnecessary dependencies. Retain LICENSE, NOTICE.md, font licences and Order Flow attribution.

## Verify

Run `npm run lint`, `npx tsc -b --force`, `npm test`, `npm run build` and `npm audit`. Set `MF_PROVIDER=demo` for `npm run check:provider`. Check affected pages in a browser. Report blockers and distinguish mocked contracts from live broker tests.
