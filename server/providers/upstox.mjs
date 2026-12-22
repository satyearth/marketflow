/**
 * Upstox (https://upstox.com/developer/api-documentation/).
 *
 * STATUS: written against Upstox's documented v2/v3 REST API, not yet run
 * against a live account. The first person to run it should work through the
 * "Verify" list in docs/PROVIDERS.md and fix anything marked TODO below.
 *
 * Setup:
 *   MF_PROVIDER=upstox
 *   UPSTOX_ACCESS_TOKEN=<the day's access token from the OAuth login flow>
 *
 * How it maps onto the contract (./types.mjs):
 *   instruments  the public NSE + BSE instrument files (no auth), read once at
 *                start: symbol → underlying key, futures and option expiries.
 *   expiries     the option expiries listed for the underlying in those files.
 *   optionChain  GET /v2/option/chain, plus the underlying's previous close
 *                from GET /v2/market-quote/quotes.
 *   futures      the nearest three futures; 1-minute candles from
 *                /v3/historical-candle/intraday (today) or /v3/historical-candle
 *                (an earlier session); the previous close and OI from daily candles.
 */
import { gunzipSync } from 'node:zlib';

const API = 'https://api.upstox.com';
const INSTRUMENTS = [
  'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz',
  'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz',
];
/** Upstox allows about 25 requests a second per user; stay well under. */
const MAX_PER_SECOND = 10;
const DAY = 86_400_000;
const MAX_RETRIES = 2;
const RETRY_BACKOFF_MS = [200, 600];
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

const ymdIst = ms => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

function retryAfterMs(res, fallbackMs) {
  const raw = res.headers?.get?.('retry-after');
  if (!raw) return fallbackMs;
  const trimmed = String(raw).trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(5_000, Math.max(100, Math.round(secs * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(5_000, Math.max(100, dateMs - Date.now()));
  }
  return fallbackMs;
}

/** Canonical index names supported cleanly across Upstox NSE/BSE instrument master files. */
const INDEX_NAME = {
  NIFTY: 'NIFTY',
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  BANKNIFTY: 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  FINNIFTY: 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  MIDCPNIFTY: 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  NIFTYNXT50: 'NIFTYNXT50',
  'NIFTY NEXT 50': 'NIFTYNXT50',
  SENSEX: 'SENSEX',
  BSX: 'SENSEX',
  BANKEX: 'BANKEX',
  BKX: 'BANKEX',
  SENSEX50: 'SENSEX50',
  SX50: 'SENSEX50',
};
const KNOWN_INDEX_SYMBOLS = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'SENSEX', 'BANKEX', 'SENSEX50', 'FOCIT']);

export function createUpstoxProvider(universe, env = process.env) {
  const token = env.UPSTOX_ACCESS_TOKEN;
  const identity = u => u.exch + ':' + u.symbol;
  const catalogueBySymbol = new Map(universe.map(u => [identity(u), u]));
  /** symbol → { key, exch, kind, lot, name, futures: [{ key, expiry }], expiries: Set } */
  const map = new Map();
  let slots = [];

  async function acquireSlot() {
    // A small token bucket: at most MAX_PER_SECOND requests in any second.
    for (;;) {
      const now = Date.now();
      slots = slots.filter(t => now - t < 1000);
      if (slots.length < MAX_PER_SECOND) { slots.push(now); break; }
      await new Promise(resolve => setTimeout(resolve, 1000 - (now - slots[0])));
    }
  }

  async function get(path) {
    for (let attempt = 0; ; attempt += 1) {
      await acquireSlot();
      const res = await fetch(`${API}${path}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status >= 300 && res.status < 400) throw new Error(`Upstox redirect blocked on ${path} to protect API credentials.`);
      if (!res.ok) {
        if (RETRYABLE_STATUSES.has(res.status) && attempt < MAX_RETRIES) {
          const wait = retryAfterMs(res, RETRY_BACKOFF_MS[attempt] ?? 600);
          await new Promise(resolve => setTimeout(resolve, wait));
          continue;
        }
        const text = await res.text().catch(() => '');
        const detail = `${res.statusText || ''} ${text}`;
        const expired = res.status === 401 && /expired/i.test(detail);
        const reason = expired ? 'token expired' : res.status === 429 ? 'rate limited' : 'request failed';
        const err = new Error(`Upstox ${res.status} ${reason}`);
        err.status = res.status;
        throw err;
      }
      const body = await res.json();
      if (body.status && body.status !== 'success') throw new Error('Upstox returned an unsuccessful response.');
      return body.data;
    }
  }

  const entry = symbol => {
    const held = map.get(symbol);
    if (!held?.key) throw new Error(`Upstox has no instrument for ${symbol}`);
    return held;
  };

  return {
    id: 'upstox',
    label: 'Upstox',

    async init() {
      if (!token) throw new Error('Set UPSTOX_ACCESS_TOKEN (see docs/PROVIDERS.md).');
      map.clear();
      const today = ymdIst(Date.now());
      const lotMeta = new Map();
      for (const url of INSTRUMENTS) {
        const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`Upstox instruments ${res.status}: ${url}`);
        const rows = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer()), { maxOutputLength: 128 * 1024 * 1024 }).toString('utf8'));
        for (const row of rows) {
          if (!['NSE_FO', 'BSE_FO'].includes(row.segment)) continue;
          if (row.instrument_type !== 'FUT' && row.instrument_type !== 'CE' && row.instrument_type !== 'PE') continue;
          const rawSym = String(row.underlying_symbol || '').trim();
          if (!rawSym) continue;
          const expiryMs = Number(row.expiry);
          if (!Number.isFinite(expiryMs)) continue;
          const expiry = ymdIst(expiryMs);
          const symbol = INDEX_NAME[rawSym.toUpperCase()] ?? rawSym.toUpperCase();
          const exch = row.segment === 'BSE_FO' ? 'BSE' : 'NSE';
          const id = exch + ':' + symbol;
          const cat = catalogueBySymbol.get(id);
          const isIndex = cat?.kind === 'index'
            || KNOWN_INDEX_SYMBOLS.has(symbol)
            || String(row.underlying_type || '').toUpperCase() === 'INDEX'
            || /_INDEX/i.test(String(row.underlying_key || ''));
          const held = map.get(id) ?? {
            symbol,
            key: row.underlying_key,
            exch: cat?.exch ?? exch,
            kind: isIndex ? 'index' : 'stock',
            lot: cat?.lot ?? 1,
            name: cat?.name ?? (row.name ? String(row.name) : symbol),
            futures: [],
            expiries: new Set(),
          };
          if (!held.key && row.underlying_key) held.key = row.underlying_key;
          const lotSize = Number(row.lot_size);
          if (Number.isFinite(lotSize) && lotSize > 0) {
            const isLive = expiry >= today;
            const prev = lotMeta.get(id);
            const better = !prev
              || (isLive && !prev.isLive)
              || (isLive && prev.isLive && expiry < prev.expiry)
              || (!isLive && !prev.isLive && expiry > prev.expiry);
            if (better) {
              lotMeta.set(id, { expiry, lot: lotSize, isLive });
              held.lot = lotSize;
            }
          }
          if (row.instrument_type === 'FUT') held.futures.push({ key: row.instrument_key, expiry });
          else held.expiries.add(expiry);
          map.set(id, held);
        }
      }
      for (const held of map.values()) held.futures.sort((a, b) => a.expiry.localeCompare(b.expiry));
      const missing = universe.filter(u => !map.has(identity(u))).map(u => u.symbol);
      if (missing.length) console.warn(`upstox: ${missing.length} fallback symbols unsupported on NSE/BSE F&O (${missing.slice(0, 15).join(' ')})`);
    },

    async instruments() {
      const seen = new Set();
      const out = [];
      for (const [id, held] of map.entries()) {
        const { symbol } = held;
        seen.add(id);
        const cat = catalogueBySymbol.get(id);
        const expiries = [...held.expiries].sort();
        out.push({
          ...(cat ?? {}),
          symbol,
          name: cat?.name ?? held.name ?? symbol,
          apiKey: cat?.apiKey ?? `${held.exch}:${symbol}`,
          lot: held.lot > 0 ? held.lot : (cat?.lot ?? 1),
          kind: held.kind,
          exch: held.exch,
          sector: held.kind === 'index' ? undefined : (cat?.sector ?? 'other'),
          expiries,
          hasOptions: expiries.length > 0,
          hasFutures: held.futures.length > 0,
          supported: expiries.length > 0 || held.futures.length > 0,
          source: 'provider',
        });
      }
      for (const u of universe) {
        if (seen.has(identity(u))) continue;
        out.push({
          ...u,
          expiries: [],
          hasOptions: false,
          hasFutures: false,
          supported: false,
          source: 'catalogue',
        });
      }
      return out.sort((a, b) => Number(b.supported !== false) - Number(a.supported !== false) || a.symbol.localeCompare(b.symbol));
    },

    async expiries(u) {
      return [...(map.get(identity(u))?.expiries ?? [])].sort();
    },

    async optionChain(u, expiry) {
      const { key } = entry(identity(u));
      const q = encodeURIComponent(key);
      const [rows, quotes] = await Promise.all([
        get(`/v2/option/chain?instrument_key=${q}&expiry_date=${expiry}`),
        get(`/v2/market-quote/quotes?instrument_key=${q}`),
      ]);
      // The quotes answer is keyed by "NSE_INDEX:Nifty 50"-style names, not the request key: take its only entry.
      const quote = Object.values(quotes ?? {})[0];
      const rawSpot = Number(rows?.[0]?.underlying_spot_price ?? quote?.last_price);
      const spot = Number.isFinite(rawSpot) ? rawSpot : 0;
      const lastPrice = quote?.last_price;
      const netChange = quote?.net_change;
      const rawPrevClose = Number.isFinite(lastPrice) && Number.isFinite(netChange)
        ? Number(lastPrice) - Number(netChange)
        : NaN;
      const prevClose = Number.isFinite(rawPrevClose) && rawPrevClose > 0 ? rawPrevClose : null;
      const leg = side => {
        if (!side?.market_data) return undefined;
        const m = side.market_data;
        const g = side.option_greeks ?? {};
        return {
          ltp: Number.isFinite(m.ltp) ? m.ltp : null,
          prevClose: Number(m.close_price) || null,
          oi: Number.isFinite(m.oi) ? m.oi : null,
          prevOi: Number.isFinite(m.prev_oi) ? Number(m.prev_oi) : null,
          volume: Number.isFinite(m.volume) ? m.volume : null,
          prevVolume: null,
          avgPrice: null,
          iv: Number.isFinite(g.iv) ? Number(g.iv) : null,
          bid: Number.isFinite(m.bid_price) ? m.bid_price : null,
          ask: Number.isFinite(m.ask_price) ? m.ask_price : null,
          bidQty: Number.isFinite(m.bid_qty) ? m.bid_qty : null,
          askQty: Number.isFinite(m.ask_qty) ? m.ask_qty : null,
          dayHigh: null,
          dayLow: null,
          lastTradeAt: null,
          delta: Number.isFinite(g.delta) ? Number(g.delta) : null,
        };
      };
      return {
        expiry, at: Date.now(), spot, prevClose, atm: null,
        strikes: (rows ?? []).map(row => ({ strike: Number(row.strike_price), call: leg(row.call_options), put: leg(row.put_options) })),
      };
    },

    async futures(u, session) {
      const held = map.get(identity(u));
      const months = (held?.futures ?? []).filter(f => f.expiry >= session).slice(0, 3);
      const today = ymdIst(Date.now());
      return Promise.all(months.map(async ({ key, expiry }) => {
        const q = encodeURIComponent(key);
        const before = ymdIst(Date.parse(`${session}T00:00:00+05:30`) - DAY);
        const from = ymdIst(Date.parse(`${session}T00:00:00+05:30`) - 15 * DAY);
        // Candles arrive newest first as [time, open, high, low, close, volume, oi].
        const [daily, minute] = await Promise.all([
          get(`/v3/historical-candle/${q}/days/1/${before}/${from}`).catch(err => {
            const status = err?.status;
            if (status === 404 || (status === undefined && /\b404\b/.test(String(err?.message ?? '')))) {
              return { candles: [] };
            }
            throw err;
          }),
          session === today
            ? get(`/v3/historical-candle/intraday/${q}/minutes/1`)
            : get(`/v3/historical-candle/${q}/minutes/1/${session}/${session}`),
        ]);
        const last = (daily?.candles ?? [])[0];
        const candles = (minute?.candles ?? [])
          .filter(c => Number.isFinite(c[4]) && Number.isFinite(c[6]) && c[6] >= 0)
          .map(c => ({ at: Date.parse(c[0]), close: c[4], oi: c[6] }))
          .filter(c => Number.isFinite(c.at) && c.close > 0 && Number.isFinite(c.oi))
          .sort((a, b) => a.at - b.at);
        return { date: expiry, prevClose: last?.[4] > 0 ? Number(last[4]) : null, prevOi: Number.isFinite(last?.[6]) && last[6] >= 0 ? last[6] : null, candles };
      }));
    },
  };
}
