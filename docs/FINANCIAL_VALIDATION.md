# MarketFlow — Financial Validation & Quantitative Reference

> **Verification Basis:** Reference tests include `tests/domain/edgeCases.test.ts`, `tests/server/partialMarket.test.ts`, `tests/domain/financialValidation.test.ts`, `tests/pages/optionChainModel.test.ts`, `tests/pages/futuresAnalyticsModel.test.ts`, `tests/pages/oiAnalyticsModel.test.ts`, and `tests/server/archive.test.ts`.

---

## 1. Unit Conventions (Exchange vs. Internal)

| Quantity | Internal Unit | Source & Conversion |
|---|---|---|
| **Prices (`ltp`, `spot`, `strike`, `prevClose`, `avgPrice`)** | Indian Rupees (`₹`) for stocks; `pts` display for indices | Providers convert paise or other units to rupees/points before returning `OptionChain` or `FuturesMonth`. Exact decimal strikes (`52.5`, `105.05`) are preserved via `fmtLevel` (`≤ 4` decimals). |
| **Open Interest (`oi`, `prevOi`)** | **Units** (shares, not lots) | `demo.mjs` generates lot multiples (`* lot`); `archive.mjs` reads `OpnIntrst` (already units in NSE/BSE UDiFF); `upstox.mjs` reads `m.oi` (units). |
| **Volume (`volume`)** | **Units** (shares) | NSE UDiFF reports contracts (`* lot`), BSE UDiFF reports units (`* 1`). `unitsTraded()` in `server/archive.mjs` infers contract vs. unit reporting from turnover (`TtlTrfVal`). |
| **Implied Volatility (`iv`)** | Percentage (`14.2` = `14.2%`) | Preserved from provider (`vendor`) or solved via BS (`model`). |
| **Timestamps (`at`, `t`, `lastTradeAt`)** | Epoch milliseconds (UTC) | Formatted and bucketed in IST (`UTC+05:30`, no DST) via `marketParts()` in `src/domain/marketSession.ts`. |

---

## 2. Core Mathematical Formulas

### 2.1 Multi-Month Futures OI Aggregation & Candle Hygiene (`futuresModel.ts`, `futuresAnalyticsModel.ts`)
Let $M_0, \dots, M_{k-1}$ be listed futures months sorted ascending by expiry date (`Near`, `Next`, `Far`), and `normaliseMonthCandles()` sort and deduplicate candles by timestamp `at` (filtering non-positive closes or negative OI):
- **Price:** Taken strictly from the near-month contract $M_0$ ($P_t = P_{0,t}$, $P_{\text{prev}} = P_{0,\text{prev}}$).
- **Combined Open Interest:**
  $$OI_t = OI_{0,t} + \sum_{j=1}^{k-1} \text{lastKnown}(OI_j, t)$$
  where $\text{lastKnown}(OI_j, t)$ is the latest candle OI of month $j$ at or before $t$, or $OI_{j,\text{prev}}$ before its first candle. A missing baseline prevents aggregation until that month has a valid reading.
- **Purpose:** Prevents expiry-week rollovers ($M_0 \to M_1$) from appearing as net OI unwinding. If `near.prevClose <= 0`, `prevClose` normalizes to `null`.

### 2.2 Windowed Returns & OI Changes (`readFuturesWindow`)
For window $W \in \{\text{day}, \text{1h}, \text{15m}\}$ with latest candle at $t_{\text{end}} = \text{last.at} + 60\text{s}$:
- **Day:** $P_{\text{from}} = P_{\text{prev}}$, $OI_{\text{from}} = OI_{\text{prev}}$.
- **Intraday ($W \in \{\text{1h}, \text{15m}\}$):** Nearest closed candle to $t_{\text{end}} - W$ within strict tolerance (`1h`: $\le 300\text{s}$, `15m`: $\le 150\text{s}$, `5m`: $\le 90\text{s}$). Gaps exceeding tolerance return `null` (never interpolated).
- **Formulas:**
  $$\Delta P\% = \frac{P_{\text{last}} - P_{\text{from}}}{P_{\text{from}}} \times 100, \qquad \Delta OI\% = \begin{cases} \frac{OI_{\text{last}} - OI_{\text{from}}}{OI_{\text{from}}} \times 100 & \text{if } OI_{\text{from}} > 0 \\ \text{null} & \text{if } OI_{\text{from}} = 0 \end{cases}$$

### 2.3 Build-Up, Breadth & Heuristic Indicators (`marketFlowModel.ts`)
- **Futures Build-Up (`futuresBuildUp`):**
  - $\Delta P > 0, \Delta OI > 0 \implies \text{LONG\_BUILD}$ | $\Delta P < 0, \Delta OI > 0 \implies \text{SHORT\_BUILD}$
  - $\Delta P > 0, \Delta OI < 0 \implies \text{SHORT\_COVER}$ | $\Delta P < 0, \Delta OI < 0 \implies \text{LONG\_UNWIND}$
  - $|\Delta P| \le 10^{-9}$ or $\Delta OI = 0 \implies \text{NEUTRAL}$; missing/unread futures $\implies \text{INSUFFICIENT}$. *(Note: positive or negative OI change alone is never treated as bullish/bearish.)*
- **Side Classification (`sideOf`):** $|\Delta P\%| \ge \text{floor}_W$ (`day`: $0.5\%$, `1h`: $0.3\%$, `15m`: $0.15\%$) $\implies$ `bullish` / `bearish`; otherwise `rangebound`.
- **Put-Call Ratio (`PCR`):** $\frac{\sum OI_{PE}}{\sum OI_{CE}}$ (`null` if $\sum OI_{CE} = 0$).
- **Support & Resistance (`heaviestLevels`):** Top 2 Put strikes $\le \text{spot}$ (Support) and Call strikes $\ge \text{spot}$ (Resistance) sorted by descending OI. Heuristic writer concentration only.
- **Accumulation Zone (`readZone`):** Sliding 15-candle stretch maximizing positive $OI_{\text{end}} - OI_{\text{start}}$ aligned with price direction.
- **Conviction & Strength (`strength`):** Heuristic within-side percentile rank (`0.45 * move + 0.35 * conviction + 0.20 * checks`, `null` when rangebound/unread)—never a trading signal.
- **Sector Median:** Exact median of measured equity constituent returns (`changePct != null`); benchmark indices are tracked separately from stock sectors.

---

## 3. Simulation & Reconstruction Models (Provenance Distinction)

| Model | File | Method & Assumptions | Explicit Limitation |
|---|---|---|---|
| **Demo Black-Scholes** | `server/providers/demo.mjs` | European BS ($r = 0.065$, $q = 0$, $T \ge 0.5/365$), quadratic IV smile, synthetic OI. Satisfies put-call parity. | Simulated; not real exchange quotes or volatility surfaces. |
| **Archive 1m Path** | `server/archive.mjs` | Brownian bridge (`rebuildPath`) anchored at real EOD `open`, `high`, `low`, `close` + eased OI (`rebuildOi`). | Closing OHLC & OI are real exchange Bhavcopy; **1-minute paths are reconstructed**, not observed tick history. |
| **Recorded Session** | `server/providers/recorded.mjs` | Real 1m futures candles; option chain is a single recorded snapshot with `spot` scaled to futures. | Option OI remains static during replay. |
| **Archive Avg Price** | `server/archive.mjs` | Infers average option premium from UDiFF notional turnover `r.value / units - r.strike`, bounded against `max(5 * ltp, 2 * high)`. | Assumes UDiFF notional convention `(strike + avg_prem) * units`. |

---

## 4. Option Chain & Payoff Analytics (`optionChainModel.ts`)

All aggregate metrics (`totalCallOi`, `totalPutOi`, `oiPcr`, `volPcr`, `maxPain`, `highestCallOi`, `highestPutOi`, `ivSkew`) operate over the **complete selected-expiry chain**, never just visible filtered strikes.

| Metric | Formula & Convention | Guardrails & Limitations |
|---|---|---|
| **Black-Scholes Greeks (`blackScholesGreeks`)** | European BS (`q = 0`, $r = 0.065$, ACT/365, 1m floor $T \ge 1/(365 \cdot 24 \cdot 60)$). `theta`/day ($\div 365$), `vega`/1% IV ($\div 100$), `rho`/1% rate ($\div 100$). | Explicitly tagged `greeksSource: 'vendor' \| 'model' \| 'unavailable'`. Assumes continuous rates and zero dividends. |
| **IV Solver (`solveImpliedVolatility`)** | Newton-Raphson + bisection fallback over $\sigma \in [0.5\%, 300\%]$ to $|P_{\text{BS}} - \text{LTP}| < 10^{-4}$. | Settled options and nonconvergent prices return `null`, as do prices where $\text{LTP} \le \text{intrinsic} + 10^{-4}$. |
| **Max Pain (`computeMaxPain`)** | Minimizes $\sum_r [OI_{CE,r}\max(0, K - K_r) + OI_{PE,r}\max(0, K_r - K)]$ across active strikes $K$. | Heuristic concentration gauge, marked `partial` when `< 5` strikes or zero OI. |
| **ATM Straddle & Implied Move** | $\text{LTP}_{CE,\text{atm}} + \text{LTP}_{PE,\text{atm}}$; $\text{atmStraddle} \div \text{spot} \times 100$ (`~0.8σ` proxy note). | Analytical expiry straddle approximation; requires positive ATM Call and Put LTPs. |
| **Option Payoff (`computePayoff`)** | Evaluates visible chart `[lo, hi]` AND analytically computes `maxProfit`, `maxLoss`, and `breakEvens` across all piecewise-linear vertices on $[0, \infty)$ ($S = 0$, every leg strike, and right-tail net Call slope). | Expiry intrinsic payoff only (excludes brokerage, STT, taxes, margin, and early-exercise effects). |
| **Futures Basis & Carry (`futuresAnalyticsModel.ts`)** | $\text{basis} = P_{\text{fut}} - \text{spot}$; $\text{basisPct} = \frac{\text{basis}}{\text{spot}} \times 100$; annualized carry $= \text{basisPct} \times \frac{365}{\text{DTE}}$ (`null` when `DTE = 0`); $\text{rolloverSharePct} = \frac{\text{nextAndFarOi}}{\text{totalOi}} \times 100$. | Missing volumes remain `null` (`N/A`), never fabricated. CSV exports sanitize formula prefixes via `csvCell()`. |
s first print. Missing baselines make the combined change unavailable. Minutes without a known OI for every listed month are skipped.
- **Purpose:** Prevents expiry-week rollovers ($M_0 \to M_1$) from appearing as net OI unwinding. If `near.prevClose <= 0`, `prevClose` normalizes to `null`.

### 2.2 Windowed Returns & OI Changes (`readFuturesWindow`)
For window $W \in \{\text{day}, \text{1h}, \text{15m}\}$ with latest candle at $t_{\text{end}} = \text{last.at} + 60\text{s}$:
- **Day:** $P_{\text{from}} = P_{\text{prev}}$, $OI_{\text{from}} = OI_{\text{prev}}$.
- **Intraday ($W \in \{\text{1h}, \text{15m}\}$):** Nearest closed candle to $t_{\text{end}} - W$ within strict tolerance (`1h`: $\le 300\text{s}$, `15m`: $\le 150\text{s}$, `5m`: $\le 90\text{s}$). Gaps exceeding tolerance return `null` (never interpolated).
- **Formulas:**
  $$\Delta P\% = \frac{P_{\text{last}} - P_{\text{from}}}{P_{\text{from}}} \times 100, \qquad \Delta OI\% = \begin{cases} \frac{OI_{\text{last}} - OI_{\text{from}}}{OI_{\text{from}}} \times 100 & \text{if } OI_{\text{from}} > 0 \\ \text{null} & \text{if } OI_{\text{from}} = 0 \end{cases}$$

### 2.3 Build-Up, Breadth & Heuristic Indicators (`marketFlowModel.ts`)
- **Futures Build-Up (`futuresBuildUp`):**
  - $\Delta P > 0, \Delta OI > 0 \implies \text{LONG\_BUILD}$ | $\Delta P < 0, \Delta OI > 0 \implies \text{SHORT\_BUILD}$
  - $\Delta P > 0, \Delta OI < 0 \implies \text{SHORT\_COVER}$ | $\Delta P < 0, \Delta OI < 0 \implies \text{LONG\_UNWIND}$
  - $|\Delta P| \le 10^{-9}$ or $\Delta OI = 0 \implies \text{NEUTRAL}$; missing/unread futures $\implies \text{INSUFFICIENT}$. *(Note: positive or negative OI change alone is never treated as bullish/bearish.)*
- **Side Classification (`sideOf`):** $|\Delta P\%| \ge \text{floor}_W$ (`day`: $0.5\%$, `1h`: $0.3\%$, `15m`: $0.15\%$) $\implies$ `bullish` / `bearish`; otherwise `rangebound`.
- **Put-Call Ratio (`PCR`):** $\frac{\sum OI_{PE}}{\sum OI_{CE}}$ (`null` if $\sum OI_{CE} = 0$).
- **Support & Resistance (`heaviestLevels`):** Top 2 Put strikes $\le \text{spot}$ (Support) and Call strikes $\ge \text{spot}$ (Resistance) sorted by descending OI. Heuristic writer concentration only.
- **Accumulation Zone (`readZone`):** Sliding 15-candle stretch maximizing positive $OI_{\text{end}} - OI_{\text{start}}$ aligned with price direction.
- **Conviction & Strength (`strength`):** Heuristic within-side percentile rank (`0.45 * move + 0.35 * conviction + 0.20 * checks`, `null` when rangebound/unread)—never a trading signal.
- **Sector Median:** Exact median of measured equity constituent returns (`changePct != null`); benchmark indices are tracked separately from stock sectors.

---

## 3. Simulation & Reconstruction Models (Provenance Distinction)

| Model | File | Method & Assumptions | Explicit Limitation |
|---|---|---|---|
| **Demo Black-Scholes** | `server/providers/demo.mjs` | European BS ($r = 0.065$, $q = 0$, $T \ge 0.5/365$), quadratic IV smile, synthetic OI. Satisfies put-call parity. | Simulated; not real exchange quotes or volatility surfaces. |
| **Archive 1m Path** | `server/archive.mjs` | Brownian bridge (`rebuildPath`) anchored at real EOD `open`, `high`, `low`, `close` + eased OI (`rebuildOi`). | Closing OHLC & OI are real exchange Bhavcopy; **1-minute paths are reconstructed**, not observed tick history. |
| **Recorded Session** | `server/providers/recorded.mjs` | Real 1m futures candles; option chain is a single recorded snapshot with `spot` scaled to futures. | Option OI remains static during replay. |
| **Archive Avg Price** | `server/archive.mjs` | Infers average option premium from UDiFF notional turnover `r.value / units - r.strike`, bounded against `max(5 * ltp, 2 * high)`. | Assumes UDiFF notional convention `(strike + avg_prem) * units`. |

---

## 4. Option Chain & Payoff Analytics (`optionChainModel.ts`)

All aggregate metrics (`totalCallOi`, `totalPutOi`, `oiPcr`, `volPcr`, `maxPain`, `highestCallOi`, `highestPutOi`, `ivSkew`) operate over the **complete selected-expiry chain**, never just visible filtered strikes.

| Metric | Formula & Convention | Guardrails & Limitations |
|---|---|---|
| **Black-Scholes Greeks (`blackScholesGreeks`)** | European BS (`q = 0`, $r = 0.065$, ACT/365, 1m floor $T \ge 1/(365 \cdot 24 \cdot 60)$). `theta`/day ($\div 365$), `vega`/1% IV ($\div 100$), `rho`/1% rate ($\div 100$). | Explicitly tagged `greeksSource: 'vendor' \| 'model' \| 'unavailable'`. Assumes continuous rates and zero dividends. |
| **IV Solver (`solveImpliedVolatility`)** | Newton-Raphson + bisection fallback over $\sigma \in [0.5\%, 300\%]$ to $|P_{\text{BS}} - \text{LTP}| < 10^{-4}$. | Returns `null` when $\text{LTP} \le \text{intrinsic} + 10^{-4}$. |
| **Max Pain (`computeMaxPain`)** | Minimizes $\sum_r [OI_{CE,r}\max(0, K - K_r) + OI_{PE,r}\max(0, K_r - K)]$ across active strikes $K$. | Heuristic concentration gauge, marked `partial` when `< 5` strikes or zero OI. |
| **ATM Straddle & Implied Move** | $\text{LTP}_{CE,\text{atm}} + \text{LTP}_{PE,\text{atm}}$; $\text{atmStraddle} \div \text{spot} \times 100$ (`~0.8σ` proxy note). | Analytical expiry straddle approximation; requires positive ATM Call and Put LTPs. |
| **Option Payoff (`computePayoff`)** | Evaluates visible chart `[lo, hi]` AND analytically computes `maxProfit`, `maxLoss`, and `breakEvens` across all piecewise-linear vertices on $[0, \infty)$ ($S = 0$, every leg strike, and right-tail net Call slope). | Expiry intrinsic payoff only (excludes brokerage, STT, taxes, margin, and early-exercise effects). |
| **Futures Basis & Carry (`futuresAnalyticsModel.ts`)** | $\text{basis} = P_{\text{fut}} - \text{spot}$; $\text{basisPct} = \frac{\text{basis}}{\text{spot}} \times 100$; annualized carry $= \text{basisPct} \times \frac{365}{\text{DTE}}$ (`null` when `DTE = 0`); $\text{rolloverSharePct} = \frac{\text{nextAndFarOi}}{\text{totalOi}} \times 100$. | Missing volumes remain `null` (`N/A`), never fabricated. CSV exports sanitize formula prefixes via `csvCell()`. |
