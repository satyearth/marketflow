/**
 * Local-first company & index logo resolver and persistent disk cache.
 *
 * Resolution priority:
 *   1. Verified local asset under public/brand/underlyings/
 *   2. Valid image in <dataDir>/logo-cache/ (refresh expired artwork in the background)
 *   3. Trusted external provider (https://api.dharun.dev) — optional, cached on disk
 *   4. Graceful miss (404 or optional 204) so the UI renders a crisp symbol-initial fallback
 *
 * Security: strict origin allowlist, manual redirect rejection, bounded payload sizes,
 * magic-byte MIME verification, active SVG content rejection, safe cache filenames,
 * bounded concurrency, inflight deduplication, negative caching, and zero broker credentials.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_LOGO_API_ORIGIN = 'https://api.dharun.dev';
const MAX_BYTES = 256 * 1024;
const MIN_BYTES = 32;
const DEFAULT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_NEGATIVE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_CONCURRENCY = 4;

const MIME_TO_EXT = {
  'image/svg+xml': '.svg',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const EXT_TO_MIME = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** Verified NSE/BSE corporate renames -> canonical or former tickers supported by logo registries. */
const STOCK_SYMBOL_ALIASES = Object.freeze({
  ZOMATO: ['ETERNAL'],
  ETERNAL: ['ZOMATO'],
  TATAMOTORS: ['TMPV'],
  TMPV: ['TATAMOTORS'],
  MINDTREE: ['LTIM'],
  LTIM: ['MINDTREE'],
  'MCDOWELL-N': ['UNITDSPR'],
  UNITDSPR: ['MCDOWELL-N'],
  CADILAHC: ['ZYDUSLIFE'],
  ZYDUSLIFE: ['CADILAHC'],
  IBULHSGFIN: ['SAMMAANCAP'],
  SAMMAANCAP: ['IBULHSGFIN'],
  MOTHERSUMI: ['MOTHERSON'],
  MOTHERSON: ['MOTHERSUMI'],
  WELSPUNIND: ['WELSPUNLIV'],
  WELSPUNLIV: ['WELSPUNIND'],
  'L&TFH': ['LTF'],
  LTF: ['L&TFH'],
  GMRINFRA: ['GMRAIRPORT'],
  GMRAIRPORT: ['GMRINFRA'],
  PVR: ['PVRINOX'],
  PVRINOX: ['PVR'],
  INFRATEL: ['INDUSTOWER'],
  INDUSTOWER: ['INFRATEL'],
  NIITTECH: ['COFORGE'],
  COFORGE: ['NIITTECH'],
  'GET&D': ['GVT&D'],
  'GVT&D': ['GET&D'],
  AEGISCHEM: ['AEGISLOG'],
});

/** Verified index asset IDs on api.dharun.dev/v1/asset-logos (requires kind=index + X-Logo-Set: asset). */
const INDEX_ASSET_ALIASES = Object.freeze({
  NIFTY: ['NIFTY', 'NIFTY50'],
  NIFTYNXT50: ['NIFTYNEXT50', 'NIFTYNXT50'],
  BANKNIFTY: ['BANKNIFTY'],
  FINNIFTY: ['FINNIFTY'],
  MIDCPNIFTY: ['MIDCPNIFTY'],
  SENSEX: ['SENSEX'],
});

const VALID_SYMBOL_RE = /^[A-Z0-9&._-]{1,40}$/;
const VALID_ISIN_RE = /^IN[A-Z0-9]{10}$/;

function inside(base, rel) {
  const full = path.normalize(path.join(base, rel));
  return full.startsWith(base + path.sep) ? full : null;
}

function normalizeLogoSymbol(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toUpperCase();
  if (!s) return null;
  // Strip common trading suffixes cleanly if present
  s = s.replace(/-(EQ|BE|BL|BZ)$/i, '');
  if (!VALID_SYMBOL_RE.test(s) || s.includes('..')) return null;
  return s;
}

function normalizeExch(raw) {
  if (typeof raw !== 'string') return '';
  const e = raw.trim().toUpperCase();
  return e === 'NSE' || e === 'BSE' ? e : '';
}

function normalizeKind(raw) {
  return raw === 'index' ? 'index' : 'stock';
}

/**
 * Inspect downloaded/local image bytes and return normalized MIME type, or null if invalid/unsafe.
 * Rejects HTML/JS, active SVG elements (<script>, <foreignObject>, on* handlers, external hrefs), and malformed headers.
 */
export function validateImageBuffer(buf, declaredMime = '') {
  if (!Buffer.isBuffer(buf) || buf.length < MIN_BYTES || buf.length > MAX_BYTES) return null;
  const cleanDeclared = String(declaredMime || '').split(';')[0].trim().toLowerCase();

  // Check raster magic numbers first
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return cleanDeclared && cleanDeclared !== 'image/png' ? null : 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    return cleanDeclared && cleanDeclared !== 'image/jpeg' && cleanDeclared !== 'image/jpg' ? null : 'image/jpeg';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return cleanDeclared && cleanDeclared !== 'image/webp' ? null : 'image/webp';
  }
  if (buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')) {
    return cleanDeclared && cleanDeclared !== 'image/gif' ? null : 'image/gif';
  }

  // Otherwise check for SVG (UTF-8)
  if (cleanDeclared && cleanDeclared !== 'image/svg+xml') return null;
  if (buf.includes(0x00)) return null;
  const text = buf.toString('utf8');
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  if (!/^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(trimmed) && !/<svg[\s>]/i.test(trimmed.slice(0, 512))) {
    return null;
  }
  if (!/<\/svg>\s*$/i.test(text.trimEnd())) return null;

  // Reject unsafe active/remote SVG content
  const forbidden = [
    /<script[\s>/]/i,
    /<\/script>/i,
    /<foreignObject[\s>/]/i,
    /<iframe[\s>/]/i,
    /<object[\s>/]/i,
    /<embed[\s>/]/i,
    /<!DOCTYPE/i,
    /<!ENTITY/i,
    /\bon[a-z]{2,24}\s*=/i,
    /(?:javascript|vbscript):/i,
    /data\s*:\s*text\/html/i,
    /(?:href|src)\s*=\s*["']\s*https?:/i,
    /url\(\s*["']?\s*https?:/i,
  ];
  for (const re of forbidden) {
    if (re.test(text)) return null;
  }
  return 'image/svg+xml';
}

function cacheKeyParts(symbol, kind, exch) {
  const safeSym = symbol.replace(/[^A-Z0-9_-]/g, '_');
  const hash = crypto.createHash('sha256').update(`${kind}:${exch || 'ANY'}:${symbol}`).digest('hex').slice(0, 10);
  return `${kind}__${exch || 'ANY'}__${safeSym}__${hash}`;
}

function buildCandidateRequests(apiOrigin, { symbol, kind, exch, isin, ambiguous }) {
  const candidates = [];
  const seen = new Set();
  const push = url => {
    if (!seen.has(url)) {
      seen.add(url);
      candidates.push(url);
    }
  };

  if (kind === 'index') {
    const aliases = INDEX_ASSET_ALIASES[symbol] ?? [symbol];
    for (const a of aliases) {
      push(`${apiOrigin}/v1/asset-logos/${encodeURIComponent(a)}?kind=index&fallback=none`);
    }
    return candidates;
  }

  const symAliases = [symbol, ...(STOCK_SYMBOL_ALIASES[symbol] ?? [])];
  if (exch) {
    for (const a of symAliases) {
      push(`${apiOrigin}/v1/logos/${encodeURIComponent(`${exch}:${a}`)}?fallback=none`);
    }
  }
  if (!ambiguous) push(`${apiOrigin}/v1/logos/${encodeURIComponent(symbol)}?fallback=none`);
  if (isin && VALID_ISIN_RE.test(isin)) {
    push(`${apiOrigin}/v1/logos/${encodeURIComponent(isin)}?fallback=none`);
  }
  for (const a of ambiguous ? [] : symAliases.slice(1)) {
    push(`${apiOrigin}/v1/logos/${encodeURIComponent(a)}?fallback=none`);
  }
  return candidates;
}

export function createLogoService(options = {}) {
  const brandDir = path.resolve(options.brandDir ?? '');
  const cacheDir = path.resolve(options.cacheDir ?? '');
  const apiOrigin = String(options.apiOrigin ?? DEFAULT_LOGO_API_ORIGIN).replace(/\/+$/, '');
  const allowInsecureLocalTest = Boolean(options.allowInsecureOriginForTest);
  const parsedOrigin = new URL(apiOrigin);
  if (parsedOrigin.protocol !== 'https:' && !(allowInsecureLocalTest && (parsedOrigin.hostname === '127.0.0.1' || parsedOrigin.hostname === 'localhost'))) {
    throw new Error(`Untrusted logo API origin: ${apiOrigin}`);
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const negativeTtlMs = options.negativeTtlMs ?? DEFAULT_NEGATIVE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_CONCURRENCY);
  const enableRemote = options.enableRemote !== false;
  const now = options.now ?? (() => Date.now());

  const inflight = new Map();
  let activeRemote = 0;
  const waiters = [];

  function acquireSlot() {
    if (activeRemote < maxConcurrency) {
      activeRemote += 1;
      return Promise.resolve();
    }
    return new Promise(resolve => waiters.push(resolve));
  }

  function releaseSlot() {
    const next = waiters.shift();
    if (next) next();
    else activeRemote = Math.max(0, activeRemote - 1);
  }

  let manifestCache;
  function loadManifest() {
    if (manifestCache) return manifestCache;
    if (!brandDir) return {};
    try {
      const p = path.join(brandDir, 'manifest.json');
      if (!fs.existsSync(p)) return {};
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) manifestCache = parsed;
      return manifestCache ?? {};
    } catch {
      return {};
    }
  }

  function matchingEntry(manifest, symbol, kind, exch) {
    const entry = manifest[symbol];
    if (!entry || typeof entry.file !== 'string' || (entry.kind ?? 'stock') !== kind) return null;
    return !exch || (entry.exch ?? 'NSE') === exch ? entry : null;
  }

  function resolveLocalAsset(symbol, kind, exch) {
    if (!brandDir) return null;
    const manifest = loadManifest();
    const entry = matchingEntry(manifest, symbol, kind, exch);
    if (!entry) return null;
    const full = inside(brandDir, entry.file);
    if (!full || !fs.existsSync(full)) return null;
    try {
      const buf = fs.readFileSync(full);
      const extMime = EXT_TO_MIME[path.extname(full).toLowerCase()] || '';
      const mime = validateImageBuffer(buf, extMime);
      if (!mime) return null;
      return { ok: true, buffer: buf, mime, source: 'local-asset', file: entry.file };
    } catch {
      return null;
    }
  }

  function readDiskMeta(keyStem) {
    if (!cacheDir) return null;
    const metaPath = inside(cacheDir, `${keyStem}.meta.json`);
    if (!metaPath || !fs.existsSync(metaPath)) return null;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      return meta && typeof meta === 'object' ? meta : null;
    } catch {
      return null;
    }
  }

  function readCachedAsset(keyStem) {
    const meta = readDiskMeta(keyStem);
    if (!meta || meta.status !== 'ok' || typeof meta.file !== 'string') return null;
    const assetPath = inside(cacheDir, meta.file);
    if (!assetPath || !fs.existsSync(assetPath)) return null;
    try {
      const buf = fs.readFileSync(assetPath);
      const mime = validateImageBuffer(buf, meta.mime || '');
      if (!mime) return null;
      return { meta, buffer: buf, mime };
    } catch {
      return null;
    }
  }

  function cachedLogo(keyStem, symbol, kind, exch) {
    return readCachedAsset(keyStem) ?? (exch && options.allowLegacyCache?.(symbol, kind, exch)
      ? readCachedAsset(cacheKeyParts(symbol, kind, '')) : null);
  }

  function writeDiskCache(keyStem, payload) {
    if (!cacheDir) return;
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      const metaPath = inside(cacheDir, `${keyStem}.meta.json`);
      if (!metaPath) return;
      if (payload.status === 'ok') {
        const ext = MIME_TO_EXT[payload.mime] || '.img';
        const file = `${keyStem}${ext}`;
        const assetPath = inside(cacheDir, file);
        if (!assetPath) return;
        fs.writeFileSync(assetPath, payload.buffer);
        fs.writeFileSync(metaPath, JSON.stringify({
          status: 'ok',
          mime: payload.mime,
          file,
          fetchedAt: now(),
          sourceUrl: payload.sourceUrl || '',
        }));
      } else {
        fs.writeFileSync(metaPath, JSON.stringify({
          status: payload.status,
          fetchedAt: now(),
          retryAfterMs: payload.retryAfterMs || negativeTtlMs,
        }));
      }
    } catch {
      /* Cache persistence failure should not break logo rendering */
    }
  }

  async function fetchRemoteCandidate(url, kind) {
    await acquireSlot();
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: 'image/svg+xml,image/png,image/webp,image/jpeg,*/*;q=0.8',
          'User-Agent': 'MarketFlow-LogoCache/1.0',
        },
      });
      if (response.status >= 300 && response.status < 400) {
        return { kind: 'invalid', status: response.status };
      }
      if (response.status === 429) {
        const header = response.headers.get('retry-after') ?? '';
        const retryMs = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now();
        return { kind: 'rate_limited', retryAfterMs: retryMs > 0 ? Math.min(retryMs, negativeTtlMs) : 1000 };
      }
      if (response.status === 404 || response.status === 204) return { kind: 'miss' };
      if (!response.ok) return { kind: 'error', status: response.status };

      if (response.headers.get('x-logo-fallback') === 'monogram' || response.headers.get('x-logo-known') === 'false') {
        return { kind: 'miss' };
      }
      if (kind === 'index') {
        const logoSet = response.headers.get('x-logo-set');
        if (logoSet && logoSet !== 'asset') return { kind: 'miss' };
      }

      const lenHeader = Number(response.headers.get('content-length'));
      if (Number.isFinite(lenHeader) && lenHeader > MAX_BYTES) return { kind: 'invalid' };

      let buf;
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_BYTES) {
            await reader.cancel().catch(() => {});
            return { kind: 'invalid' };
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
        buf = Buffer.concat(chunks, total);
      } else {
        buf = Buffer.from(await response.arrayBuffer());
        if (buf.length > MAX_BYTES) return { kind: 'invalid' };
      }
      const mime = validateImageBuffer(buf, response.headers.get('content-type') || '');
      if (!mime) return { kind: 'invalid' };

      return { kind: 'ok', buffer: buf, mime, sourceUrl: url };
    } catch {
      return { kind: 'error' };
    } finally {
      releaseSlot();
    }
  }

  async function resolve({ symbol: rawSymbol, kind: rawKind = 'stock', exch: rawExch = '', isin: rawIsin = '', refresh = false, remote } = {}) {
    const symbol = normalizeLogoSymbol(rawSymbol);
    if (!symbol) return { ok: false, status: 'bad_symbol' };
    const kind = normalizeKind(rawKind);
    const exch = normalizeExch(rawExch);
    const isin = typeof rawIsin === 'string' && VALID_ISIN_RE.test(rawIsin.trim().toUpperCase()) ? rawIsin.trim().toUpperCase() : '';
    const allowRemote = enableRemote && remote !== false;
    const ambiguous = options.isAmbiguous?.(symbol);
    if (ambiguous && !exch) return { ok: false, status: 'unavailable' };

    // Priority 1: Verified existing local asset
    const local = resolveLocalAsset(symbol, kind, exch);
    if (local) return local;

    const keyStem = cacheKeyParts(symbol, kind, exch);
    const cached = cachedLogo(keyStem, symbol, kind, exch);
    const ageMs = cached ? now() - Number(cached.meta.fetchedAt || 0) : Infinity;

    // Priority 2: Valid locally cached logo
    if (cached && !refresh) {
      const stale = ageMs < 0 || ageMs >= cacheTtlMs;
      if (stale && allowRemote && !inflight.has(keyStem)) {
        // Keep a validated image visible while its replacement downloads.
        void resolve({ symbol, kind, exch, isin, refresh: true }).catch(() => {});
      }
      return { ok: true, buffer: cached.buffer, mime: cached.mime, source: stale ? 'disk-stale' : 'disk-cache', file: cached.meta.file };
    }

    // Negative cache check (skip hammering upstream after a recent miss/rate-limit)
    const meta = !refresh && readDiskMeta(keyStem);
    if (meta && meta.status !== 'ok') {
      const cooldown = Number(meta.retryAfterMs || negativeTtlMs);
      const missAge = now() - Number(meta.fetchedAt || 0);
      if (missAge >= 0 && missAge < cooldown) {
        return { ok: false, status: meta.status === 'rate_limited' ? 'rate_limited' : 'miss', source: 'negative-cache' };
      }
    }

    if (!allowRemote || typeof fetchImpl !== 'function') {
      if (cached) return { ok: true, buffer: cached.buffer, mime: cached.mime, source: 'disk-stale', file: cached.meta.file };
      return { ok: false, status: 'unavailable' };
    }

    if (inflight.has(keyStem)) return inflight.get(keyStem);

    const task = (async () => {
      const urls = buildCandidateRequests(apiOrigin, { symbol, kind, exch, isin, ambiguous });
      let sawError = false;
      let rateLimitedMs = 0;

      for (const url of urls) {
        let res = await fetchRemoteCandidate(url, kind);
        // Back off outside the worker pool. Retry only an interrupted or busy
        // upstream, never a missing logo, unsafe payload or redirect.
        if (res.kind === 'error' && (!res.status || res.status === 408 || res.status >= 500)) {
          await new Promise(resolve => setTimeout(resolve, 350));
          res = await fetchRemoteCandidate(url, kind);
        }
        if (res.kind === 'ok') {
          writeDiskCache(keyStem, { status: 'ok', mime: res.mime, buffer: res.buffer, sourceUrl: res.sourceUrl });
          return { ok: true, buffer: res.buffer, mime: res.mime, source: 'remote-cached' };
        }
        if (res.kind === 'rate_limited') {
          rateLimitedMs = res.retryAfterMs || negativeTtlMs;
          break;
        }
        if (res.kind === 'error') {
          sawError = true;
          break;
        }
      }

      if (cached) {
        return { ok: true, buffer: cached.buffer, mime: cached.mime, source: 'disk-stale', file: cached.meta.file };
      }
      if (rateLimitedMs > 0) {
        writeDiskCache(keyStem, { status: 'rate_limited', retryAfterMs: rateLimitedMs });
        return { ok: false, status: 'rate_limited', source: 'remote' };
      }
      if (!sawError) {
        writeDiskCache(keyStem, { status: 'miss', retryAfterMs: negativeTtlMs });
        return { ok: false, status: 'miss', source: 'remote' };
      }
      return { ok: false, status: 'unavailable', source: 'remote' };
    })();

    inflight.set(keyStem, task);
    try {
      return await task;
    } finally {
      inflight.delete(keyStem);
    }
  }

  function auditUniverse(instruments = []) {
    const manifest = loadManifest();
    const summary = {
      total: instruments.length,
      localAsset: 0,
      diskCached: 0,
      negativeCached: 0,
      needsResolution: 0,
      indices: { total: 0, localAsset: 0, diskCached: 0, monogramFallback: 0 },
      stocks: { total: 0, localAsset: 0, diskCached: 0, monogramFallback: 0 },
      missingLocalSymbols: [],
    };
    for (const u of instruments) {
      const symbol = normalizeLogoSymbol(u?.symbol);
      if (!symbol) continue;
      const kind = normalizeKind(u?.kind);
      const exch = normalizeExch(u?.exch);
      summary[kind === 'index' ? 'indices' : 'stocks'].total += 1;

      const entry = matchingEntry(manifest, symbol, kind, exch);
      const full = entry
        ? inside(brandDir, entry.file)
        : null;
      if (full && fs.existsSync(full)) {
        summary.localAsset += 1;
        summary[kind === 'index' ? 'indices' : 'stocks'].localAsset += 1;
        continue;
      }

      const keyStem = cacheKeyParts(symbol, kind, exch);
      const cached = cachedLogo(keyStem, symbol, kind, exch);
      if (cached) {
        summary.diskCached += 1;
        summary[kind === 'index' ? 'indices' : 'stocks'].diskCached += 1;
        continue;
      }

      const meta = readDiskMeta(keyStem);
      if (meta && meta.status && meta.status !== 'ok') {
        summary.negativeCached += 1;
        summary[kind === 'index' ? 'indices' : 'stocks'].monogramFallback += 1;
      } else {
        summary.needsResolution += 1;
      }
      summary.missingLocalSymbols.push({ symbol, kind, exch });
    }
    return summary;
  }

  return {
    resolve,
    auditUniverse,
    loadManifest,
    cacheDir,
    brandDir,
    apiOrigin,
  };
}
