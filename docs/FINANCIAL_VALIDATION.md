# Financial validation

Use `tests/domain/financialValidation.test.ts`, `tests/domain/edgeCases.test.ts`, the page model tests and `tests/server/partialMarket.test.ts` when changing calculations.

## Inputs and provenance

- Normalize prices to rupees or index points. Preserve strikes and levels to four decimal places with `fmtLevel` and `levelText`. Store timestamps as epoch milliseconds and bucket sessions by IST.
- Open interest (OI) and volume use underlying units. Convert lots once. In `server/archive.mjs`, `unitsTraded()` checks turnover to distinguish contracts from units. Estimated option premium uses turnover per unit minus strike, subject to plausibility checks.
- Demo prices, volatility smiles and OI are simulated. Recorded replay follows minute futures candles with a fixed option snapshot and scaled spot. Archive data uses end-of-day prices and OI. Its minute prices and OI are reconstructed paths. Never count them as observed intraday trades.
- Preserve unavailable values and partial data flags. Keep vendor Greeks, model estimates and missing values distinguishable.

## Futures and positioning

In `src/domain/futuresModel.ts`, sort and deduplicate candles with `normaliseMonthCandles()`. Reject nonpositive closes and negative OI. `combineMonths()` uses near-month prices and sums OI across listed months to account for rollover. At each near-month minute, use each other month's latest OI at or before that time, or its previous OI before the first reading. Skip minutes without a full set. Missing previous OI prevents a combined daily change.

`readFuturesWindow()` compares the last close with the previous session for daily readings. Intraday windows use the nearest earlier candle end within `SCAN_WINDOW_TOLERANCE_MS`. Do not interpolate across gaps. Percentage change is `100 * (last - baseline) / baseline` for positive baselines. Zero starting OI leaves the percentage unavailable.

| Price | OI rises | OI falls |
| --- | --- | --- |
| Rises | Long build-up | Short covering |
| Falls | Short build-up | Long unwinding |

An absolute price change at most 1e-9 or unchanged OI is neutral. Missing inputs are insufficient. These classifications do not establish trader intent.

- Basis equals futures price minus spot. Annualized carry is `100 * basis / spot * 365 / daysToExpiry` for positive spot and time. Rollover share is next and far OI divided by total OI when positive.
- Market Flow defaults to movement thresholds of 0.5% daily, 0.3% hourly and 0.15% over 15 minutes. Sector medians use measured equity returns and exclude benchmark indices.
- The accumulation zone selects the direction-aligned stretch with the largest positive OI addition. Strength weights movement, conviction and checks at 45%, 35% and 20%. These are heuristics.

## Options and expiry payoff

Use the entire selected expiry in `src/pages/option-chain/optionChainModel.ts`, regardless of visible strike filters. Missing quotes, fewer than five strikes or no OI can make a chain partial.

- Put-call ratios divide put totals by call totals for OI or volume. A zero denominator yields no ratio. Support and resistance highlight concentrated put OI at or below spot and call OI at or above spot.
- Max Pain minimizes total OI-weighted call and put intrinsic value across candidate strikes. The ATM straddle sums positive call and put premiums at the same strike. Neither predicts settlement.
- European Black-Scholes estimates assume a 6.5% annual rate, zero dividend yield, ACT/365 and a one-minute time floor for the chain. Theta is per day. Vega and rho are per percentage point. IV is displayed in percent.
- `solveImpliedVolatility()` uses Newton steps with bisection over 0.5% to 300% volatility. Require pricing error below 0.0001 within 40 iterations. Reject settled contracts, prices at or within 0.0001 above discounted intrinsic value and failed solves.
- `computePayoff()` evaluates expiry intrinsic value net of premiums from zero to infinity. Check zero, all strikes and the final net call slope for extrema, break-evens and unbounded tails beyond the chart. Exclude brokerage, taxes, margin and early exercise.
