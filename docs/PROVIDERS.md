# Market Data Providers

MarketFlow talks only to its own backend (`server/index.mjs`). Every data source implements a small provider module in `server/providers/` normalized into standard rupee prices and underlying unit quantities.

## Implemented Adapters (`server/providers/`)

| Provider ID | Mode / Provenance | Verification Status | Notes & Capabilities |
|---|---|---|---|
| `demo` | `simulated` | **Verified locally** | Deterministic synthetic F&O spots, 1m Brownian-bridge futures candles, and European Black-Scholes option chains (`r = 6.5%`, `q = 0`). No credentials needed. |
| `recorded` | `recorded` | **Verified with synthetic fixtures** | Replays local 1m futures & static option snapshot `.json.gz` files (`data/recorded/`, excluded from public distribution due to exchange/vendor terms; `tests/server/recorded.test.ts` tests full contract via synthetic temp fixtures). |
| `archive` | `reconstructed` | **Verified with synthetic fixtures** | Reads local EOD Bhavcopy data (`data/archive/`, excluded from public distribution; `tests/server/archive.test.ts` tests Bhavcopy parsing & reconstruction via synthetic CSV fixtures). |
| `upstox` | `live` / `delayed` | **Mock-tested** | Implemented against Upstox v2/v3 REST endpoints & gzipped NSE/BSE instrument master (`tests/server/upstox.test.ts`). Live run requires user-supplied `UPSTOX_ACCESS_TOKEN`. |
| `http` | Configurable (`live` / `delayed` / `recorded` / `simulated`) | **Mock-tested** | Configurable REST JSON bridge supporting custom endpoint paths, auth headers/tokens, and UI JSON `fieldMap` (`tests/server/http.test.ts`). |

## Normalized Data Contract (`server/providers/types.mjs`)

| Method | Called | Expected Output |
|---|---|---|
| `init()` *(optional)* | Once at startup / switch | Load instrument master & validate credentials; throw a descriptive error on failure. |
| `instruments()` *(optional)* | Once after `init()` | Discover available NSE/BSE F&O symbols, exchanges (`NSE`/`BSE`), lot sizes, `hasOptions`, `hasFutures`, and `supported`. |
| `expiries(u)` | Once per session per underlying | Ascending `YYYY-MM-DD` live expiries. |
| `optionChain(u, expiry)` | Every 1m in market hours (or on demand) | `{ expiry, at, spot, prevClose, atm, strikes: [{ strike, call, put }] }` in rupees (`₹`), units (not lots), and `%` IV (`14.5` = `14.5%`). |
| `futures(u, session)` | On demand (`60s` cache) | Up to 3 contract months nearest first: `{ date, prevClose, prevOi, candles: [{ at, close, oi }] }` sorted ascending by candle start ms. |

## Connecting a Custom HTTP / JSON Feed

Use the **Custom HTTP / JSON Feed** profile in `/setup` (or set `MF_PROVIDER=http`) with `MF_HTTP_BASE_URL`:
- `examples/http-api-server.mjs` demonstrates expected default JSON response shapes.
- `examples/http-map.example.mjs` or UI **Field Mapping** (`fieldMap`: `dataPath`, `expiriesKey`, `spotKey`, `strikesKey`, `strikeKey`, `callKey`, `putKey`, `ltpKey`, `oiKey`, `ivKey`, `deltaKey`, `candlesKey`) translates custom API schemas without modifying MarketFlow code.
- Use **Simulated test feed** for synthetic bridges. Put credentials only in the token and header fields. Changing the base URL clears saved HTTP authentication unless you explicitly provide it again. Use a path beginning with `/` for each endpoint.
- Remote HTTP endpoints require `https://` (`http://` is permitted only on `localhost` / `127.0.0.1` / `::1`); 3xx redirects, link-local/metadata hosts (`169.254.*`, `0.0.0.0`), and unsafe headers are blocked. Rate limiting defaults to `MF_HTTP_RPS` (1–50 req/s) with bounded `Retry-After` handling on `429`/`503`.

## Evaluated Indian Broker Catalog (`server/providers/registry.mjs`)

Major Indian broker APIs (`zerodha-kite`, `dhan`, `angel-one`, `fyers`, `groww`, `icici-breeze`, `alice-blue`) are catalogued in `BROKER_EVALUATION` (`GET /api/providers`) with verified official authentication models, rate limits, and subscription constraints—and remain marked `connectable: false` until dedicated adapters are implemented and tested (compatible self-hosted bridges can still connect via `http`).

## Adding a Native Broker Adapter

1. Copy `server/providers/template.mjs` to `server/providers/<broker>.mjs` and implement `init`, `expiries`, `optionChain`, and `futures` (converting paise -> rupees, lots -> units, and sorting candles oldest-first).
2. Register the adapter in `server/providers/index.mjs` and `server/providers/registry.mjs`, and document any env overrides in `.env.example`.
3. Validate against contract assertions: `MF_PROVIDER=<broker> npm run check:provider`.
4. Add unit/contract tests using mocked fixtures matching `tests/server/upstox.test.ts` before attempting live verification.
