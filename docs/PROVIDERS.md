# Market data providers

Use API Connection for normal setup. An explicit `MF_PROVIDER` overrides the saved selection. Keep tokens private and out of command history.

| ID | Source | Verification |
| --- | --- | --- |
| `demo` | Simulated prices, futures and options | Local provider check |
| `recorded` | Recorded minute candles and a fixed option snapshot | Synthetic replay fixtures |
| `archive` | Exchange end-of-day files with reconstructed minute paths | Synthetic Bhavcopy fixtures |
| `upstox` | Upstox v2/v3 and compressed instrument master | Mock contracts only |
| `http` | Custom JSON service with declared data source | Mock and local integration tests |

The catalog in `server/providers/registry.mjs` also lists brokers without native adapters. Entries marked `connectable: false` require a compatible bridge or a new adapter.

## Local replay

Exchange and vendor datasets are excluded from distribution. Use only data you have permission to access and keep the resulting files private. The scripts create output folders as needed.

- **Archive** ? Run `npm run fetch:nse` to download NSE/BSE files and build sessions in `data/archive/`. Raw files are cached in `.cache/` there. Run `npm run dev:archive` to replay.
- **Recording** ? Configure an authorized provider in the recording process environment (see [.env.example](../.env.example)). Run `npm run record -- YYYY-MM-DD` with the desired session date, then `npm run dev:recorded`. Each run uses a single option snapshot even for multiple dates. Files go in `data/recorded/`. Set `MF_RECORDED_DATE` to choose an older session.

## Custom HTTP / JSON Feed

Use [the example server](../examples/http-api-server.mjs) for response shapes and [the mapping example](../examples/http-map.example.mjs) for field names. Configure the base URL, endpoint paths beginning with `/` and field mapping in the local form. Mark synthetic sources as **Simulated test feed**.

Use HTTPS except for loopback bridges. Use the token and headers fields for authentication. Changing the base URL clears saved HTTP authentication unless supplied again. Redirects are blocked. `MF_HTTP_RPS` defaults to 10 requests per second (range 1-50). The adapter bounds retries on 429 and 503 responses.

## Adapter contract

See [types.mjs](../server/providers/types.mjs) and [unit conventions](FINANCIAL_VALIDATION.md). Optional `init()` validates access and optional `instruments()` returns exchange, symbol, lot size and capabilities.

- `expiries(u)` returns ascending IST dates.
- `optionChain(u, expiry)` returns expiry, timestamp, spot, previous close, ATM and strikes with call and put quotes.
- `futures(u, session)` returns up to three months, nearest first, with previous close, previous OI and chronological minute candles.

Start with `server/providers/template.mjs`. Register the adapter in `index.mjs` and `registry.mjs` in that directory. Document environment options, add mocked tests and run `npm run check:provider` with the adapter selected. Report live verification separately.
