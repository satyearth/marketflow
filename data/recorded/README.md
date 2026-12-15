# Recorded sessions (local user captures)

Real Indian F&O recorded sessions (`*.json.gz`) are **excluded from public distribution** to respect NSE, BSE, and market-data vendor redistribution terms.

- For out-of-the-box exploration without external market files, use built-in synthetic **Demo Mode** (`MF_PROVIDER=demo`).
- With your own authorized broker feed connected, you can record a local session for personal use:

```bash
MF_PROVIDER=upstox UPSTOX_ACCESS_TOKEN=... npm run record -- 2026-11-03
npm run dev:recorded
```

Generated `data/recorded/*.json.gz` files stay local and are ignored by Git. Automated test verification (`server/recorded.test.ts`) uses synthetic in-memory/temp fixtures rather than redistributed exchange files.
