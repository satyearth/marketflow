/**
 * Client-side logo resolution for MarketFlow underlyings.
 *
 * Resolution priority:
 *   1. Explicit curated local asset from /brand/underlyings/manifest.json
 *   2. Persistent server-cached / on-demand asset via GET /api/logos/image
 *   3. Crisp monogram fallback (failure memoized in sessionStorage so missing
 *      symbols are not retried repeatedly during navigation or market refresh)
 */

export interface UnderlyingLogo {
  file: string;
  name: string;
  kind?: 'index' | 'stock';
  exch?: string;
  wikidata?: string;
  commons?: string;
  source?: string;
  via?: 'commons' | 'site-icon';
}

export interface LogoLookupOptions {
  symbol: string;
  kind?: 'index' | 'stock';
  exch?: string;
  isin?: string;
  localOnly?: boolean;
}

const BASE = '/brand/underlyings';
const FAILURE_STORAGE_KEY = 'mf-logo-failures-v2';
const FAILURE_TTL_MS = 30_000;
const VALID_SYMBOL_RE = /^[A-Z0-9&._-]{1,40}$/;

let manifest: Record<string, UnderlyingLogo> | null = null;
let manifestRetryAt = 0;
let inflight: Promise<Record<string, UnderlyingLogo>> | null = null;
let manifestAbort: AbortController | null = null;
let manifestEpoch = 0;
let failureMap: Map<string, number> | null = null;

export function logoIdentity(opts: LogoLookupOptions): LogoLookupOptions {
  const raw = opts.symbol.trim().toUpperCase().replace(/-(EQ|BE|BL|BZ)$/, '');
  const prefix = /^(NSE|BSE):/.exec(raw)?.[1];
  const exch = normalizeExch(opts.exch);
  const symbol = prefix && exch && exch !== prefix ? '' : raw.replace(/^(NSE|BSE):/, '');
  return { ...opts, symbol, exch: prefix || exch };
}

function normalizeExch(exch?: string): string {
  const e = (exch || '').trim().toUpperCase();
  return e === 'NSE' || e === 'BSE' ? e : '';
}

function logoFailureKey({ symbol, kind = 'stock', exch = '' }: Pick<LogoLookupOptions, 'symbol' | 'kind' | 'exch'>): string {
  return `${kind}:${normalizeExch(exch) || 'ANY'}:${symbol}`;
}

function loadFailureMap(): Map<string, number> {
  if (failureMap) return failureMap;
  const map = new Map<string, number>();
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(FAILURE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, number>;
        const cutoff = Date.now();
        for (const [k, ts] of Object.entries(parsed)) {
          if (typeof ts === 'number' && ts > cutoff) map.set(k, ts);
        }
      }
    }
  } catch {
    /* ignore storage errors */
  }
  failureMap = map;
  return map;
}

function persistFailureMap(map: Map<string, number>): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const obj: Record<string, number> = {};
      for (const [k, ts] of map.entries()) obj[k] = ts;
      sessionStorage.setItem(FAILURE_STORAGE_KEY, JSON.stringify(obj));
    }
  } catch {
    /* ignore quota/security errors */
  }
}

export function logoRetryDelay(opts: LogoLookupOptions): number {
  const map = loadFailureMap();
  const key = logoFailureKey(opts);
  const ts = map.get(key);
  if (!ts) return 0;
  const remaining = ts - Date.now();
  if (remaining <= 0) map.delete(key);
  return Math.max(0, Math.min(remaining, FAILURE_TTL_MS));
}

export function clearLogoFailure(opts: LogoLookupOptions): void {
  if (loadFailureMap().delete(logoFailureKey(opts))) persistFailureMap(loadFailureMap());
}

export function rememberLogoFailure(opts: LogoLookupOptions, retried: boolean): void {
  const map = loadFailureMap();
  map.set(logoFailureKey(opts), Date.now() + (retried ? FAILURE_TTL_MS : 1500));
  persistFailureMap(map);
}

function clearFailedLogos(): void {
  failureMap = new Map();
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(FAILURE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Reset manifest state for isolated tests. */
export function resetLogoRegistryForTests(): void {
  manifestEpoch += 1;
  manifestAbort?.abort();
  manifestAbort = null;
  manifest = null;
  manifestRetryAt = 0;
  inflight = null;
  clearFailedLogos();
}

function waitForRetry(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Share one startup request. A failed manifest must not disable local artwork for the session. */
async function readManifest(signal: AbortSignal): Promise<Record<string, UnderlyingLogo> | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) return null;
    if (attempt && !(await waitForRetry(250 * 3 ** (attempt - 1), signal))) return null;
    if (signal.aborted) return null;
    const attemptController = new AbortController();
    const onAbort = () => attemptController.abort(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => {
      attemptController.abort(new DOMException('Timeout', 'TimeoutError'));
    }, 2500);
    try {
      const response = await fetch(`${BASE}/manifest.json`, { signal: attemptController.signal });
      if (signal.aborted) return null;
      if (response.ok) {
        const data = await response.json();
        if (signal.aborted) return null;
        if (data && typeof data === 'object' && !Array.isArray(data)) return data;
      } else if (response.status === 404) break;
    } catch { /* Retry interrupted startup or a truncated response. */ }
    finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
    }
  }
  // The API also checks bundled artwork before accessing the disk or remote cache.
  return null;
}

function manifestExpired(): boolean {
  return manifestRetryAt > 0 && Date.now() >= manifestRetryAt;
}

export function loadUnderlyingLogos(): Promise<Record<string, UnderlyingLogo>> {
  if (manifest && !manifestExpired()) return Promise.resolve(manifest);
  if (!inflight) {
    const epoch = manifestEpoch;
    const controller = new AbortController();
    manifestAbort = controller;
    inflight = readManifest(controller.signal).then(data => {
      if (epoch !== manifestEpoch) return manifest ?? {};
      inflight = null;
      manifestAbort = null;
      manifestRetryAt = data ? 0 : Date.now() + FAILURE_TTL_MS;
      manifest = data ?? {};
      return manifest;
    });
  }
  return inflight;
}

/** Synchronous lookup into the already-loaded curated local manifest. */
function underlyingLogoUrl(symbol: string, kind: 'index' | 'stock', exch: string): string | null {
  if (!manifest) return null;
  const entry = manifest[symbol];
  if (!entry || typeof entry.file !== 'string') return null;
  if ((entry.kind ?? 'stock') !== kind || (exch && (entry.exch ?? 'NSE') !== exch)) return null;
  return `${BASE}/${entry.file}`;
}

/**
 * Resolve the preferred image URL once the manifest is loaded, falling back to
 * /api/logos/image for missing/replaced/newly discovered symbols unless offline/failed.
 */
export function resolveLogoUrl(opts: LogoLookupOptions, retry = false): string | null {
  const { symbol: norm, exch = '' } = logoIdentity(opts);
  const kind = opts.kind === 'index' ? 'index' : 'stock';
  if (!norm || !VALID_SYMBOL_RE.test(norm) || norm.includes('..')) return null;

  // Priority 1: Verified existing local asset
  const local = underlyingLogoUrl(norm, kind, exch);
  if (local) return local;

  // Wait until the local manifest finishes loading so known local assets don't double-request /api/logos/image
  if (!manifest || manifestExpired() || opts.localOnly) return null;

  if (!retry && logoRetryDelay({ symbol: norm, kind, exch })) return null;

  // Priority 2/3: Persistent disk-cached or on-demand API image served from 'self'
  const params = new URLSearchParams({ symbol: norm, kind, fallback: 'monogram' });
  if (exch) params.set('exch', exch);
  const isin = (opts.isin || '').trim().toUpperCase();
  if (/^IN[A-Z0-9]{10}$/.test(isin)) params.set('isin', isin);
  return `/api/logos/image?${params.toString()}`;
}
