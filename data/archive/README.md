# NSE & BSE archive sessions (local user builds)

Built end-of-day Bhavcopy archives (`data/archive/*.json.gz` and `data/archive/.cache/`) are **excluded from public distribution** because exchange market data remains subject to NSE and BSE terms.

- Users wishing to inspect reconstructed 1-minute sessions locally on their own machine can fetch public exchange files directly from NSE/BSE:

```bash
npm run fetch:nse
npm run dev:archive
```

Downloaded CSVs and generated `.json.gz` files stay local and are ignored by Git. Automated tests (`server/archive.test.ts`) use inline synthetic CSV fixtures.
