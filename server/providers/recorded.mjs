/**
 * A recorded real session, replayed live: real futures minute by minute, real
 * option chains, no keys needed.
 *
 * Reads local data/recorded/<date>.json.gz files written by `npm run record`.
 * MF_RECORDED_DATE picks the session, or the newest one by default.
 * The session is replayed in real time from 09:20 to 15:30 and round again,
 * like the demo market, so the board always moves.
 *
 * Futures are the session's own 1-minute candles. A chain is one snapshot
 * taken when the session was recorded: its open interest stays as recorded,
 * and its spot follows the near-month future minute by minute (scaled by the
 * snapshot's spot-to-future ratio), so the moves on the board are the day's
 * real moves.
 *
 * Archive sessions (kind: "archive", from the exchanges' end-of-day bhavcopy)
 * carry the day's real closing chains and real futures open, high, low, close
 * and open interest; their 1-minute path is rebuilt between those points.
 */
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MINUTE = 60_000;
const SESSION_MINUTES = 375;
const REPLAY_FROM = 5;
const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const BSE_INDICES = new Set(['SENSEX', 'BANKEX', 'SENSEX50', 'FOCIT']);
const ALL_INDICES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', ...BSE_INDICES]);
const keyOf = (exch, symbol) => `${exch}:${symbol}`;
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isQualifiedKey = k => typeof k === 'string' && k.indexOf(':') > 0 && k.indexOf(':') < k.length - 1;

/**
 * `options` lets the same replay serve another folder of sessions: the
 * `archive` provider replays data/archive (built by `npm run fetch:nse`).
 */
export function createRecordedProvider(universe = [], options = {}) {
  const {
    id = 'recorded',
    dir: defaultDir = 'data/recorded',
    dirEnv = 'MF_RECORDED_DIR',
    dateEnv = 'MF_RECORDED_DATE',
    label = 'Recorded',
    hint = 'Record one with `npm run record`',
  } = options;
  const dir = path.resolve(ROOT, process.env[dirEnv] || defaultDir);
  const catByKey = new Map();
  const catBySymbol = new Map();
  for (const u of universe ?? []) {
    if (u?.exch && u?.symbol) catByKey.set(keyOf(u.exch, u.symbol), u);
    if (u?.symbol) {
      const list = catBySymbol.get(u.symbol) ?? [];
      list.push(u);
      catBySymbol.set(u.symbol, list);
    }
  }
  let day = null;
  /** key → ratio for scaling the snapshot's spot to each minute. */
  const scale = new Map();

  const openOf = date => Date.parse(`${date}T09:15:00+05:30`);
  const now = () => {
    if (!day) return Date.now();
    const loop = (SESSION_MINUTES - REPLAY_FROM) * MINUTE;
    return openOf(day.date) + REPLAY_FROM * MINUTE + (Date.now() % loop);
  };
  /** The near future's close at the last minute closed by `at`, or null. */
  const nearCloseAt = (key, at) => {
    const candles = day.futures[key]?.[0]?.candles;
    if (!candles?.length) return null;
    let close = null;
    for (const candle of candles) {
      if (candle.at + MINUTE > at) break;
      close = candle.close;
    }
    return close ?? candles[0].close;
  };
  const resolveKey = (u, store) => {
    if (!day || !u?.symbol || !isPlainObject(store)) return null;
    const sym = u.symbol;
    const exch = u.exch;
    if (day.schema === 2) {
      if (!exch) return null;
      const qk = keyOf(exch, sym);
      return hasOwn(store, qk) ? qk : null;
    }
    // Schema v1 backward-compatibility: prefer exchange-qualified key, then unambiguous bare symbol.
    if (exch) {
      const qk = keyOf(exch, sym);
      if (hasOwn(store, qk)) return qk;
      // Do not silently cross-match if a qualified key exists for another exchange.
      const suffix = `:${sym}`;
      for (const k of Object.keys(store)) {
        if (k !== qk && k.endsWith(suffix)) return null;
      }
      if (!hasOwn(store, sym)) return null;
      if (BSE_INDICES.has(sym) && exch !== 'BSE') return null;
      const catMatches = catBySymbol.get(sym) ?? [];
      if (catMatches.length > 0 && !catMatches.some(c => c.exch === exch)) return null;
      return sym;
    }
    if (!hasOwn(store, sym)) return null;
    // Never silently resolve an ambiguous dual-listed symbol without an exchange.
    const catMatches = catBySymbol.get(sym) ?? [];
    if (new Set(catMatches.map(c => c.exch).filter(Boolean)).size > 1) return null;
    return sym;
  };
  const recordedExpiriesOf = held => {
    if (!held) return [];
    if (day?.schema === 2) {
      if (Array.isArray(held.recordedExpiries)) return [...held.recordedExpiries];
      return held.chain?.expiry ? [held.chain.expiry] : [];
    }
    if (Array.isArray(held.ladder) && held.ladder.length) return [...held.ladder];
    return held.chain?.expiry ? [held.chain.expiry] : [];
  };

  const provider = {
    id,
    label: `${label} session`,
    dataKind: id === 'archive' ? 'reconstructed' : 'recorded',
    alwaysLive: true,
    now,

    async init() {
      const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort() : [];
      if (!files.length) throw new Error(`No recorded sessions in ${path.relative(ROOT, dir) || dir}. ${hint}, or use MF_PROVIDER=demo.`);
      const wanted = process.env[dateEnv];
      const file = wanted ? files.find(f => f.startsWith(wanted)) : files.at(-1);
      if (!file) throw new Error(`No ${id} session for ${wanted}. Available: ${files.map(f => f.slice(0, 10)).join(', ')}.`);
      const parsed = JSON.parse(gunzipSync(fs.readFileSync(path.join(dir, file))).toString('utf8'));
      if (!isPlainObject(parsed) || (parsed.schema !== 1 && parsed.schema !== 2)) {
        throw new Error(`${file}: unknown schema ${parsed?.schema}.`);
      }
      if (!isPlainObject(parsed.chains) || !isPlainObject(parsed.futures)) {
        throw new Error(`${file}: malformed session (missing chains or futures).`);
      }
      day = parsed;
      scale.clear();
      for (const [key, entry] of Object.entries(day.chains)) {
        const last = day.futures[key]?.[0]?.candles?.at(-1)?.close;
        scale.set(key, last && entry?.chain?.spot ? entry.chain.spot / last : null);
      }
      provider.dataKind = id === 'archive' || day.kind === 'archive' ? 'reconstructed' : 'recorded';
      provider.label = `${label} ${dateLabel.format(openOf(day.date))}`;
    },

    async instruments() {
      if (!day) return universe.map(u => ({ ...u, hasOptions: true, hasFutures: true, supported: true, source: 'catalogue' }));
      const seen = new Set();
      const out = [];
      for (const rawKey of new Set([...Object.keys(day.chains ?? {}), ...Object.keys(day.futures ?? {})])) {
        const ch = day.chains?.[rawKey];
        const futs = day.futures?.[rawKey] ?? [];
        let sym;
        let exch;
        let u;
        let idKey;
        if (isQualifiedKey(rawKey)) {
          const sep = rawKey.indexOf(':');
          exch = rawKey.slice(0, sep);
          sym = rawKey.slice(sep + 1);
          idKey = rawKey;
          u = catByKey.get(rawKey);
        } else {
          sym = rawKey;
          const matches = catBySymbol.get(sym) ?? [];
          u = matches.length === 1 ? matches[0] : undefined;
          exch = u?.exch ?? (BSE_INDICES.has(sym) ? 'BSE' : 'NSE');
          idKey = keyOf(exch, sym);
        }
        seen.add(idKey);
        const expiries = recordedExpiriesOf(ch);
        const hasOptions = Boolean(ch?.chain?.strikes?.length);
        const hasFutures = Boolean(futs.length);
        const kind = u?.kind ?? (ALL_INDICES.has(sym) ? 'index' : 'stock');
        out.push({
          ...(u ?? {}),
          symbol: sym,
          name: u?.name ?? sym,
          apiKey: u?.apiKey ?? idKey,
          lot: u?.lot ?? 1,
          kind,
          exch,
          sector: kind === 'index' ? undefined : (u?.sector ?? 'other'),
          expiries,
          hasOptions,
          hasFutures,
          supported: hasOptions || hasFutures,
          source: 'provider',
        });
      }
      for (const u of universe) {
        const idKey = keyOf(u.exch, u.symbol);
        if (seen.has(idKey)) continue;
        out.push({ ...u, expiries: [], hasOptions: false, hasFutures: false, supported: false, source: 'catalogue' });
      }
      return out.sort((a, b) => Number(b.supported !== false) - Number(a.supported !== false) || a.symbol.localeCompare(b.symbol) || a.exch.localeCompare(b.exch));
    },

    async expiries(u) {
      const key = resolveKey(u, day?.chains);
      if (!key) return [];
      return recordedExpiriesOf(day.chains[key]);
    },

    async optionChain(u, expiry) {
      const key = resolveKey(u, day?.chains);
      const labelKey = u?.exch ? keyOf(u.exch, u.symbol) : u?.symbol;
      if (!key) throw new Error(`${day?.schema === 2 ? labelKey : u.symbol} was not recorded.`);
      const held = day.chains[key];
      if (expiry) {
        if (day.schema === 2) {
          const recorded = recordedExpiriesOf(held);
          if (!recorded.includes(expiry) || (held.chain?.expiry && expiry !== held.chain.expiry)) {
            throw new Error(`Expiry ${expiry} was not recorded for ${labelKey}.`);
          }
        } else if (held.chain?.expiry && expiry !== held.chain.expiry) {
          throw new Error(`Expiry ${expiry} was not recorded for ${u.symbol}.`);
        }
      }
      const at = now();
      const ratio = scale.get(key);
      const close = ratio ? nearCloseAt(key, at) : null;
      const near = day.futures[key]?.[0];
      return {
        ...held.chain,
        expiry: held.chain.expiry || expiry,
        at,
        spot: close ? Math.round(close * ratio * 100) / 100 : held.chain.spot,
        prevClose: ratio && near?.prevClose ? Math.round(near.prevClose * ratio * 100) / 100 : held.chain.prevClose,
      };
    },

    async futures(u, session) {
      if (!day || session !== day.date) return [];
      const key = resolveKey(u, day.futures);
      if (!key) return [];
      const at = now();
      return (day.futures[key] ?? []).map(month => ({ ...month, candles: month.candles.filter(c => c.at + MINUTE <= at) }));
    },
  };
  return provider;
}
