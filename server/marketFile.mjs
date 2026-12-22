/**
 * The market file (schema 1): every underlying's option chain at its nearest
 * live expiry, one series each, in the compact form the page reads with
 * `parseMarketFile` (src/domain/contractScanModel.ts). The
 * round trip is pinned by marketFile.test.ts.
 *
 * Input is a provider's OptionChain (server/providers/types.mjs): rupees and
 * units. Each row is an 18-field array:
 *   [strike, side(0 call | 1 put), ltp, prevClose, oi, prevOi, volume, prevVolume,
 *    avgPrice, iv, bid, ask, bidQty, askQty, dayHigh, dayLow, lastTradeAt, delta]
 */

const finite = value => typeof value === 'number' && Number.isFinite(value);
const num = value => (finite(value) ? value : 0);
const orNull = value => (finite(value) ? value : null);
const positiveOrNull = value => (finite(value) && value > 0 ? value : null);
const quantity = v => finite(v) && v >= 0 ? v : null;
// `round2` is intentionally retained for wire size and display parity on
// `spot`, `ltp`, `avgPrice`, `iv`, `bid`, and `ask` (pinned by marketFile.test.ts).
// `strike`, `prevClose`, `dayHigh`, `dayLow`, and `delta` are passed through unrounded.
const price = v => quantity(v) == null ? null : round2(v);
const round2 = value => Math.round(value * 100) / 100;

/** One side of one strike as a row, or null when it has neither OI nor volume (unless kept idle). */
function legRow(strike, side, leg, keepIdle = false) {
  const oi = quantity(leg.oi);
  const volume = quantity(leg.volume);
  if (!keepIdle && !(oi > 0) && !(volume > 0)) return null;
  return [
    strike, side, price(leg.ltp), positiveOrNull(leg.prevClose), oi, quantity(leg.prevOi), volume, quantity(leg.prevVolume),
    leg.avgPriceEstimated ? null : price(leg.avgPrice), price(leg.iv), price(leg.bid), price(leg.ask),
    quantity(leg.bidQty), quantity(leg.askQty), positiveOrNull(leg.dayHigh), positiveOrNull(leg.dayLow), orNull(leg.lastTradeAt), orNull(leg.delta),
  ];
}

const byStrikeThenSide = (a, b) => a[0] - b[0] || a[1] - b[1];

/** One chain → one series, or null when it has no priced spot. */
export function encodeSeries(underlying, chain, readAt) {
  const spot = num(chain?.spot);
  if (!(spot > 0)) return null;
  const rows = [];
  const idle = [];
  const ladder = [];
  for (const row of chain.strikes ?? []) {
    const strike = num(row?.strike);
    if (!(strike > 0)) continue;
    let listed = false;
    for (const [side, leg] of [[0, row.call], [1, row.put]]) {
      if (!leg) continue;
      listed = true;
      const encoded = legRow(strike, side, leg);
      if (encoded) rows.push(encoded);
      else idle.push(legRow(strike, side, leg, true));
    }
    if (listed) ladder.push(strike);
  }
  ladder.sort((a, b) => a - b);
  // No at-the-money strike from the source: the listed strike nearest spot.
  const atm = positiveOrNull(chain.atm) ?? (ladder.length ? ladder.reduce((best, k) => (Math.abs(k - spot) < Math.abs(best - spot) ? k : best)) : null);
  return {
    s: underlying.symbol,
    x: underlying.exch,
    k: underlying.kind === 'index' ? 'index' : 'stock',
    e: chain.expiry,
    lot: underlying.lot,
    ls: underlying?.source === 'provider' ? 'api' : 'catalogue',
    t: Math.round(readAt),
    tp: positiveOrNull(chain.at),
    sp: round2(spot),
    pc: positiveOrNull(chain.prevClose),
    atm,
    r: rows.sort(byStrikeThenSide),
    ks: ladder,
    z: idle.sort(byStrikeThenSide),
  };
}

/** The whole file: every series read this tick, the stored minutes, and each symbol's live expiries. */
export function marketFile({ at, date, series, minutes, ladders, sessionClose }) {
  return { schema: 1, t: Math.round(at), date, sessionClose, series, minutes, ladders };
}
