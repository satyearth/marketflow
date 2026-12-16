/**
 * Underlying universe — loader + search for all F&O underlyings.
 *
 * `public/underlyings.json` lists every F&O underlying: symbol, name, exchange
 * key, lot size, kind and sector. Data providers map these symbols to their own
 * instrument ids (server/providers).
 *
 * The app keeps working with the embedded indices even if the JSON
 * fails to load — loading only EXTENDS the universe, never replaces it.
 */



export interface Underlying {
  symbol: string;         // app-facing symbol, e.g. 'NIFTY'
  name: string;
  apiKey: string;         // exchange key, e.g. 'NSE:NIFTY50'
  lot: number;
  /** Upcoming expiries captured with the catalogue or discovered dynamically from provider. */
  expiries?: string[];
  kind: 'index' | 'stock';
  exch: string;           // 'NSE' | 'BSE'
  sector?: string;        // sector tag for stocks
  baskets?: string[];     // overlapping themes: psu, defence, tata-group, …
  supported?: boolean;    // false when missing on the active provider
  hasOptions?: boolean;
  hasFutures?: boolean;
  source?: 'provider' | 'catalogue';
}

/** Label + size for every theme, published alongside the rows. */
export interface ThemeDirectory {
  sectors: Record<string, { label: string; count: number }>;
  baskets: Record<string, { label: string; count: number }>;
}

let universe: Underlying[] | null = null;
let themeDirectory: ThemeDirectory | null = null;
let loadPromise: Promise<Underlying[]> | null = null;

/** Underlyings the header always pins on top */
export const PINNED_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX'];

/** Compact market cards shown in the global header. */
export const HEADER_MARKET_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'SENSEX'];

const UNDERLYING_SEARCH_ALIASES: Record<string, string[]> = {
  INDHOTEL: ['INDIAN HOTELS CO', 'INDIAN HOTELS COMPANY'],
  POLYCAB: ['POLYCAB INDIA'],
};

const UNIVERSE_FETCH_ATTEMPTS = 3;
const UNIVERSE_RETRY_BASE_MS = 300;

/** A response worth asking for again: the server is up but not answering yet. */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * GET a same-origin file, retrying a dropped connection or a transient server
 * status with a short backoff. `fetch` rejects with a TypeError for transport
 * failures — DNS, TLS, connection reset — which is the case that matters here.
 */
async function fetchWithRetry(url: string): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < UNIVERSE_FETCH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, UNIVERSE_RETRY_BASE_MS * 3 ** (attempt - 1)));
    }
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!isRetryableStatus(res.status)) return res;
      lastError = new Error(`${url}: HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${url}: unreachable`);
}

/**
 * Load the underlying universe once per session (memoised promise) and
 * register every entry in the analytics resolver so fetchers/WS/ATM
 * rounding work for any symbol. Safe to call repeatedly.
 */
export function loadUnderlyings(force = false): Promise<Underlying[]> {
  if (force) loadPromise = null;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const [catPayload, apiPayload] = await Promise.all([
        (async () => {
          const res = await fetchWithRetry('/underlyings.json');
          if (!res.ok) throw new Error(`underlyings.json: HTTP ${res.status}`);
          return res.json() as Promise<{ underlyings?: Underlying[]; themes?: ThemeDirectory }>;
        })().catch(() => null),
        fetch('/api/instruments', { cache: 'no-store' })
          .then(r => (r.ok ? (r.json() as Promise<{ instruments?: Underlying[]; dynamic?: boolean }>) : null))
          .catch(() => null),
      ]);

      const catList = Array.isArray(catPayload?.underlyings) ? catPayload.underlyings : [];
      const catBySym = new Map(catList.filter(u => u && typeof u.symbol === 'string').map(u => [u.symbol, u]));
      if (catPayload?.themes && typeof catPayload.themes === 'object') {
        themeDirectory = catPayload.themes;
      }

      const apiList = Array.isArray(apiPayload?.instruments) ? apiPayload.instruments : [];
      const raw = apiList.length > 0
        ? apiList.map(u => {
          const base = catBySym.get(u.symbol);
          return {
            ...(base ?? {}),
            ...u,
            sector: u.kind === 'index' ? undefined : (u.sector ?? base?.sector),
            name: u.name || base?.name || u.symbol,
          };
        })
        : catList;

      const valid = raw.filter(u =>
        u && typeof u.symbol === 'string' && typeof u.apiKey === 'string' && u.apiKey.includes(':') && u.lot > 0
      );

      if (valid.length === 0) {
        const legacy = raw.some((u: any) => u && u.scrip !== undefined && u.apiKey === undefined);
        throw new Error(
          raw.length === 0
            ? 'underlyings.json: no entries'
            : `underlyings.json: all ${raw.length} entries rejected${
                legacy ? ' — each entry needs symbol, apiKey (EXCHANGE:SYMBOL), lot and kind' : ''
              }`,
        );
      }

      universe = valid;
      if (valid.length < raw.length) {
        console.warn(`[Underlyings] ${raw.length - valid.length} of ${raw.length} entries were rejected.`);
      }
      return valid;
    } catch (err) {
      console.error('[Underlyings] Failed to load universe.', err);
      universe = [];
      return [];
    }
  })();
  return loadPromise;
}

export function refreshUnderlyings(): Promise<Underlying[]> {
  return loadUnderlyings(true);
}

/** Synchronous access after load (empty until loadUnderlyings resolves) */
/** Sector and basket labels from the same catalogue file; null until it has loaded. */
export function getThemeDirectory(): ThemeDirectory | null {
  return themeDirectory;
}

export function getUniverse(): Underlying[] {
  return universe ?? [];
}

/**
 * Rank-based search: prefix matches first, then substring on symbol,
 * then substring on name. Case-insensitive. Indices float to the top.
 */
export function searchUnderlyings(query: string, list: Underlying[], limit = 30): Underlying[] {
  const q = query.trim().toUpperCase();
  if (!q) return list.slice(0, limit);
  const compactQuery = q.replace(/[^A-Z0-9]/g, '');
  const tokens = q.split(/[^A-Z0-9]+/).filter(Boolean);
  const scored: { u: Underlying; score: number }[] = [];
  for (const u of list) {
    const sym = u.symbol.toUpperCase();
    const name = (u.name || '').toUpperCase();
    const aliases = (UNDERLYING_SEARCH_ALIASES[u.symbol] || []).join(' ').toUpperCase();
    const haystack = `${sym} ${name} ${aliases}`;
    const compactHaystack = haystack.replace(/[^A-Z0-9]/g, '');
    let score = -1;
    if (sym === q) score = 0;
    else if (sym.startsWith(q)) score = 1;
    else if (name.startsWith(q)) score = 1.5;
    else if (sym.includes(q)) score = 2;
    else if (name.includes(q)) score = 3;
    else if (aliases.includes(q)) score = 3.25;
    else if (compactQuery && compactHaystack.includes(compactQuery)) score = 3.5;
    else if (tokens.length > 1 && tokens.every(token => haystack.includes(token))) score = 4;
    if (score >= 0) scored.push({ u, score: score + (u.kind === 'index' ? 0 : 0.5) });
  }
  return scored.sort((a, b) => a.score - b.score || a.u.symbol.localeCompare(b.u.symbol)).slice(0, limit).map(s => s.u);
}

// ── Favourites & Recent (localStorage) ──

const RECENT_KEY = 'ui:underlying:recent';
const RECENT_LIMIT = 8;

export function getRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}

export function pushRecent(symbol: string): void {
  if (PINNED_SYMBOLS.includes(symbol)) return; // pinned ones don't need recency
  const next = [symbol, ...getRecent().filter(s => s !== symbol)].slice(0, RECENT_LIMIT);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* quota */ }
}
