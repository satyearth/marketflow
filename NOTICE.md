# Third-party and authorship notices

**MarketFlow** is publicly available, source-available software licensed under the **PolyForm Noncommercial License 1.0.0** ([`LICENSE`](LICENSE)): free for permitted non-commercial use with zero MarketFlow subscription; commercial use requires a separate licence from [Mr. Chartist](https://mrchartist.com).

## Codebase Authorship & Upstream Attribution
- **Original Base Software ("Order Flow"):** Copyright &copy; 2026 **Mr. Chartist** (`https://mrchartist.com`), licensed under PolyForm Noncommercial 1.0.0 (`Required Notice` retained in `LICENSE`).
- **MarketFlow Extensions, Redesign, Quantitative Modules, Security Hardening, Installer & Documentation:** Copyright &copy; 2026 **Satyarth Ranjan**, licensed under PolyForm Noncommercial 1.0.0.

## Third-Party Assets, Fonts, Libraries & Exclusions

| Asset / Dependency | Location | License & Redistribution Status |
|---|---|---|
| Permitted company logos (`73` assets) | `public/brand/underlyings/` | Trademarks of their owners used solely for nominative instrument identification (no endorsement). Only entries documented in [`public/brand/underlyings/manifest.json`](public/brand/underlyings/manifest.json) (which preserves per-asset source pages, Commons filenames, and `PD` / `CC0` / `CC BY 4.0` / `CC BY-SA 4.0` attribution links) are bundled; non-free Wikipedia "Fair use" logos and corporate website-scraped `site-icon` files are excluded from distribution and fall back cleanly to crisp built-in monograms. |
| Optional on-demand logo API | `https://api.dharun.dev/v1/logos`, `/v1/asset-logos` | Optional runtime HTTP lookup (`api.dharun.dev`, AGPL-3.0 upstream web service; no AGPL code is bundled in MarketFlow). Disabled cleanly via `MF_LOGO_REMOTE=0`; receives no broker credentials and caches valid images locally under `server/data/logo-cache/`. |
| Chartist Sans & Chartist Sans Flex fonts | `src/assets/fonts/` | SIL Open Font License 1.1. Subsetted/renamed Plus Jakarta Sans (Copyright 2020 The Plus Jakarta Sans Project Authors) and Google Sans Flex (Copyright 2015 The Google Sans Flex Authors), modified by Mr. Chartist. OFL license texts ship beside the fonts. |
| Inter symbols font | `src/assets/fonts/inter-symbols-var.woff2` | SIL Open Font License 1.1 (Copyright 2016 The Inter Project Authors). |
| Phosphor Icons | `@phosphor-icons/react` | MIT License. |
| npm packages (`react`, `vite`, `motion`, etc.) | `node_modules/` | Permissive licenses (MIT, ISC, BSD, Apache-2.0); verified zero bundled GPL/AGPL runtime dependencies. |
| Recorded & NSE archive datasets | `data/recorded/`, `data/archive/` | **Excluded from public redistribution.** Real exchange/vendor market-data `.json.gz` files remain subject to NSE, BSE, and vendor terms and are `.gitignore`d (`data/*/*.json.gz`). Users can explore built-in synthetic Demo Mode or fetch/record sessions locally for personal use (`npm run fetch:nse`, `npm run record`). |

Demo-market prices are simulated. Exchange, company, and index names (`NSE`, `BSE`, `NIFTY`, `SENSEX`, etc.) are trademarks of their respective owners.
