type ContractSide = 'CE' | 'PE';
export type ScanWindow = '5m' | '15m' | '30m' | '1h' | 'day';
export type IntradayWindow = Exclude<ScanWindow, 'day'>;
export const SCAN_WINDOW_MINUTES: Record<IntradayWindow, number> = { '5m': 5, '15m': 15, '30m': 30, '1h': 60 };

/**
 * How far the stored minute may sit from the exact lookback and still be
 * printed under the window's name. 5m and 15m are the chain's own insight
 * tolerances; a 7-minute gap under "5m" is a wrong number, not a generous one.
 */
export const SCAN_WINDOW_TOLERANCE_MS: Record<IntradayWindow, number> = {
  '5m': 90_000, '15m': 150_000, '30m': 180_000, '1h': 300_000,
};

/** One contract at one moment, in ₹ and units exactly as the market file stores it. */
export interface ContractQuote {
  strike: number;
  side: ContractSide;
  /** Last traded price. It can come from an earlier session: volume 0 means untraded today. */
  ltp: number | null;
  /** Null when there is no honest day change (untraded today or no previous close). */
  prevClose: number | null;
  oi: number | null;
  prevOi: number | null;
  /** Contracts traded this session, in units (not lots). */
  volume: number | null;
  /** Previous session's volume, in LOTS as supplied. */
  prevVolumeLots: number | null;
  /** Session average traded price; × volume = rupees traded today. */
  avgPrice: number | null;
  iv: number | null;
  bid: number | null;
  ask: number | null;
  bidQty: number | null;
  askQty: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  lastTradeAt: number | null;
  /** The vendor's delta, as the chain shows it; null when not supplied. */
  delta: number | null;
}

export interface ContractSeries {
  symbol: string;
  kind: 'index' | 'stock';
  expiry: string;
  lot: number;
  lotSource: 'catalogue' | 'api';
  /** When this series was read (epoch ms). */
  at: number;
  spot: number;
  spotPrevClose: number | null;
  atm: number | null;
  quotes: ContractQuote[];
  /** The vendor's own chain time (ms), when the file carries it. */
  tape?: number | null;
  /** Every listed strike, and the legs quoted with no open interest and no volume (files from 27 Sep on). */
  ladder?: number[] | null;
  idle?: ContractQuote[];
}

export interface ContractMarket {
  sessionClose?: number;
  /** Reading time of the file as a whole (epoch ms). */
  at: number;
  /** IST session date, YYYY-MM-DD. */
  date: string;
  series: ContractSeries[];
  /** Stored minutes available as window baselines, ascending: [HHMM, epoch ms]. */
  minutes: Array<[string, number]>;
  /**
   * Each underlying's full list of live expiries, when known. A market read one
   * expiry at a time holds only the chosen series, so its position (current,
   * next, far) must come from the ladder, not from what the file holds.
   */
  ladders?: Record<string, string[]>;
}

// ── Market file (schema 1) ────────────────────────────────────────────────

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const orNull = (value: unknown): number | null => (finite(value) ? value : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseRow(row: unknown): ContractQuote | null {
  if (!Array.isArray(row) || row.length < 17) return null;
  const [strike, side, ltp, prevClose, oi, prevOi, volume, prevVolumeLots, avgPrice, iv, bid, ask, bidQty, askQty, dayHigh, dayLow, lastTradeAt, delta] = row;
  if (!finite(strike) || strike <= 0 || (side !== 0 && side !== 1)) return null;
  if (![ltp, oi, volume, avgPrice, bid, ask, bidQty, askQty].every(v => v === null || (finite(v) && v >= 0))) return null;
  return {
    strike, side: side === 0 ? 'CE' : 'PE', ltp, prevClose: orNull(prevClose), oi, prevOi: orNull(prevOi), volume,
    prevVolumeLots: orNull(prevVolumeLots), avgPrice, iv: orNull(iv), bid, ask, bidQty, askQty,
    dayHigh: orNull(dayHigh), dayLow: orNull(dayLow), lastTradeAt: orNull(lastTradeAt),
    // An 18th field since 26 Sep; files written before it have 17.
    delta: orNull(delta),
  };
}

/** Validates the whole file; a malformed series is dropped, never guessed at. */
export function parseMarketFile(body: unknown): ContractMarket | null {
  if (!body || typeof body !== 'object') return null;
  const file = body as Record<string, unknown>;
  if (file.schema !== 1 || !finite(file.t) || typeof file.date !== 'string' || !DATE.test(file.date) || !Array.isArray(file.series)) return null;
  const series: ContractSeries[] = [];
  for (const raw of file.series as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.s !== 'string' || (item.k !== 'index' && item.k !== 'stock') || typeof item.e !== 'string' || !DATE.test(item.e)) continue;
    if (!finite(item.lot) || !Number.isInteger(item.lot) || item.lot <= 0 || !finite(item.t) || !finite(item.sp) || item.sp <= 0 || !Array.isArray(item.r)) continue;
    const quotes = (item.r as unknown[]).map(parseRow).filter((quote): quote is ContractQuote => quote !== null);
    series.push({
      symbol: item.s, kind: item.k, expiry: item.e, lot: item.lot, lotSource: item.ls === 'api' ? 'api' : 'catalogue',
      at: item.t, spot: item.sp, spotPrevClose: finite(item.pc) && item.pc > 0 ? item.pc : null,
      atm: finite(item.atm) && item.atm > 0 ? item.atm : null, quotes,
      tape: finite(item.tp) && item.tp > 0 ? item.tp : null,
      ladder: Array.isArray(item.ks) && item.ks.every(k => finite(k) && k > 0) ? (item.ks as number[]) : null,
      idle: Array.isArray(item.z) ? (item.z as unknown[]).map(parseRow).filter((quote): quote is ContractQuote => quote !== null) : [],
    });
  }
  const minutes = Array.isArray(file.minutes)
    ? (file.minutes as unknown[]).filter((entry): entry is [string, number] => Array.isArray(entry) && typeof entry[0] === 'string' && /^\d{4}$/.test(entry[0]) && finite(entry[1]))
      .sort((a, b) => a[1] - b[1])
    : [];
  // Each symbol's live expiries (files from 27 Sep): positions come from these, not from what one minute holds.
  const ladders: Record<string, string[]> = {};
  if (file.ladders && typeof file.ladders === 'object' && !Array.isArray(file.ladders)) {
    for (const [symbol, list] of Object.entries(file.ladders as Record<string, unknown>)) {
      if (Array.isArray(list) && list.length && list.every(date => typeof date === 'string' && DATE.test(date))) ladders[symbol] = [...(list as string[])].sort();
    }
  }
  return { at: file.t, sessionClose: finite(file.sessionClose) ? file.sessionClose : undefined, date: file.date, series, minutes, ...(Object.keys(ladders).length ? { ladders } : {}) };
}
