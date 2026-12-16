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
const FAILURE_STORAGE_KEY = 'mf-logo-failures-v1';
const FAILURE_TTL_MS = 15 * 60 * 1000;
const VALID_SYMBOL_RE = /^[A-Z0-9&._-]{1,40}$/;

let manifest: Record<string, UnderlyingLogo> | null = null;
let inflight: Promise<Record<string, UnderlyingLogo>> | null = null;
let failureMap: Map<string, number> | null = null;

function normalizeSymbol(symbol: string): string {
  return (symbol || '').trim().toUpperCase().replace(/-(EQ|BE|BL|BZ)$/i, '');
}

function normalizeExch(exch?: string): string {
  const e = (exch || '').trim().toUpperCase();
  return e === 'NSE' || e === 'BSE' ? e : '';
}

export function logoFailureKey({ symbol, kind = 'stock', exch = '' }: Pick<LogoLookupOptions, 'symbol' | 'kind' | 'exch'>): string {
  return `${kind}:${normalizeExch(exch) || 'ANY'}:${normalizeSymbol(symbol)}`;
}

function loadFailureMap(): Map<string, number> {
  if (failureMap) return failureMap;
  const map = new Map<string, number>();
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(FAILURE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, number>;
        const cutoff = Date.now() - FAILURE_TTL_MS;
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

export function hasFailedLogo(opts: Pick<LogoLookupOptions, 'symbol' | 'kind' | 'exch'>): boolean {
  const map = loadFailureMap();
  const key = logoFailureKey(opts);
  const ts = map.get(key);
  if (!ts) return false;
  if (Date.now() - ts > FAILURE_TTL_MS) {
    map.delete(key);
    persistFailureMap(map);
    return false;
  }
  return true;
}

export function rememberLogoFailure(opts: Pick<LogoLookupOptions, 'symbol' | 'kind' | 'exch'>): void {
  const map = loadFailureMap();
  map.set(logoFailureKey(opts), Date.now());
  persistFailureMap(map);
}

export function clearFailedLogos(): void {
  failureMap = new Map();
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(FAILURE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Reset manifest state for isolated tests. */
export function resetLogoRegistryForTests(): void {
  manifest = null;
  inflight = null;
  clearFailedLogos();
}

/** Load the local manifest once per session. An absent or broken file resolves to {}. */
export function loadUnderlyingLogos(): Promise<Record<string, UnderlyingLogo>> {
  if (manifest) return Promise.resolve(manifest);
  if (inflight) return inflight;
  if (typeof fetch !== 'function') {
    manifest = {};
    return Promise.resolve(manifest);
  }
  inflight = fetch(`${BASE}/manifest.json`)
    .then(response => (response.ok ? response.json() : {}))
    .then((data: Record<string, UnderlyingLogo>) => {
      manifest = data && typeof data === 'object' ? data : {};
      return manifest;
    })
    .catch(() => {
      manifest = {};
      return manifest;
    });
  return inflight;
}

/** Synchronous lookup into the already-loaded curated local manifest. */
export function underlyingLogoUrl(symbol: string, kind: 'index' | 'stock' = 'stock'): string | null {
  const norm = normalizeSymbol(symbol);
  if (!norm || !manifest) return null;
  const entry = manifest[norm];
  if (!entry || typeof entry.file !== 'string') return null;
  if (kind === 'index' && entry.kind && entry.kind !== 'index') return null;
  return `${BASE}/${entry.file}`;
}

/**
 * Resolve the preferred image URL once the manifest is loaded, falling back to
 * /api/logos/image for missing/replaced/newly discovered symbols unless offline/failed.
 */
export function resolveLogoUrl(opts: LogoLookupOptions): string | null {
  const norm = normalizeSymbol(opts.symbol);
  const kind = opts.kind === 'index' ? 'index' : 'stock';
  if (!norm || !VALID_SYMBOL_RE.test(norm) || norm.includes('..')) return null;

  // Priority 1: Verified existing local asset
  const local = underlyingLogoUrl(norm, kind);
  if (local) return local;

  // Wait until the local manifest finishes loading so known local assets don't double-request /api/logos/image
  if (!manifest || opts.localOnly) return null;

  const exch = normalizeExch(opts.exch);
  if (hasFailedLogo({ symbol: norm, kind, exch })) return null;

  // Priority 2/3: Persistent disk-cached or on-demand API image served from 'self'
  const params = new URLSearchParams({ symbol: norm, kind });
  if (exch) params.set('exch', exch);
  const isin = (opts.isin || '').trim().toUpperCase();
  if (/^IN[A-Z0-9]{10}$/.test(isin)) params.set('isin', isin);
  return `/api/logos/image?${params.toString()}`;
}
