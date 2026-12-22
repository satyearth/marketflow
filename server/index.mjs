/**
 * Order Flow's server: the page's only data source, and its host.
 *
 *   GET /api/status                  which provider, its clock, what the last build did
 *   GET /api/market                  the market file: every underlying's nearest-expiry chain
 *   GET /api/market/<date>/<HHMM>    an earlier minute of today (the 15m / 1h windows)
 *   GET /api/futures/<SYMBOL>?session=YYYY-MM-DD   its futures months and 1-minute candles
 *   GET /*                           the built page from dist/ (npm run build)
 *
 * Where the numbers come from is a provider (server/providers): the built-in
 * demo market by default, or a broker adapter chosen with MF_PROVIDER. The
 * collector asks the provider for each underlying's expiries once a session
 * and its nearest live chain each minute, eight at a time, and writes the
 * market file. Futures are read on demand and kept briefly. Session rules
 * (holidays, the close, settled expiries) come from the page's own
 * src/domain/marketSession.ts, so the server and the page never disagree.
 *
 *   PORT=8787  HOST=127.0.0.1  MF_PROVIDER=demo  MF_DATA_DIR=server/data
 *
 * Security. It listens on this machine only (HOST=127.0.0.1) unless told
 * otherwise. MF_BASIC_AUTH=user:password puts every route behind a password.
 * Only GET and HEAD; only the routes below; the futures route reads only the
 * current session; no cross-origin reads unless MF_CORS_ORIGIN names one;
 * strict security headers on every answer; provider errors are logged here,
 * never sent to the browser.
 */
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeSeries, marketFile } from './marketFile.mjs';
import { createConfigStore, providerEnvFromConfig } from './configStore.mjs';
import { createLogoService } from './logos.mjs';
import { BROKER_EVALUATION, PROVIDER_SPECS } from './providers/registry.mjs';

const FIELD_MAP_KEYS = [
  'dataPath', 'expiriesKey', 'spotKey', 'prevCloseKey',
  'strikesKey', 'strikeKey', 'callKey', 'putKey',
  'ltpKey', 'oiKey', 'prevOiKey', 'volumeKey', 'ivKey', 'deltaKey',
  'futuresMonthsKey', 'futuresDateKey', 'candlesKey',
];

function sanitizeFieldMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const key of FIELD_MAP_KEYS) {
    if (typeof raw[key] === 'string' && raw[key].trim()) {
      out[key] = raw[key].trim().slice(0, 80);
    }
  }
  return Object.keys(out).length ? out : null;
}
import { createProvider, PROVIDERS } from './providers/index.mjs';
import { parseSafeHeaders, validateHttpBaseUrl, validateHttpPath } from './providers/http.mjs';
import { filterLiveExpiries, getLatestTradingSessionDate, isMarketSessionTime, marketParts, marketSessionBounds } from '../src/domain/marketSession.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKERS = 8;
/** A futures read is kept this long: the page asks again every two minutes. */
const FUTURES_KEEP_MS = 60_000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];

const hhmmOf = at => { const p = marketParts(at); return `${String(Math.floor(p.minuteOfDay / 60)).padStart(2, '0')}${String(p.minuteOfDay % 60).padStart(2, '0')}`; };

/** A path under `base`, or null when it would leave it. */
function inside(base, rel) {
  const full = path.normalize(path.join(base, rel));
  return full.startsWith(base + path.sep) || full === base ? full : null;
}

function classifyProviderError(err) {
  const msg = String(err?.message || err || '');
  if (/expired/i.test(msg) && /token|401|auth/i.test(msg)) return 'token_expired';
  if (/401|403|invalid.*token|unauthorized|Set UPSTOX_ACCESS_TOKEN/i.test(msg)) return 'invalid_credentials';
  if (/429|rate.?limit|too many/i.test(msg)) return 'rate_limited';
  if (/No underlying answered/i.test(msg)) return 'data_unavailable';
  return 'connection_failed';
}

export function redactErrorText(err, secrets = {}) {
  let safe = String(err?.message || err || '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b[Bb]asic\s+(?![A-Z]?[a-z]+\b)[A-Za-z0-9+/=]{8,}/g, 'Basic [redacted]')
    .replace(/(\bauthorization["']?\s*[:=]\s*["']?)(?:(?:Bearer|Basic)\s+)?[^\r\n,;'"}\]]+/gi, '$1[redacted]')
    .replace(/(\bx-api-key["']?\s*[:=]\s*["']?)[^\r\n,;'"}\]]+/gi, '$1[redacted]')
    .replace(/([?&](?:token|access_token|api_key|apikey|secret|password|authorization)=)[^&\s]+/gi, '$1[redacted]');
  const values = Object.values(secrets ?? {});
  if (secrets?.httpHeaders) {
    try { values.push(...Object.values(parseSafeHeaders(secrets.httpHeaders))); } catch { /* invalid input */ }
  }
  const expanded = new Set();
  for (const secretVal of values) {
    if (typeof secretVal === 'string' && secretVal.length >= 4) {
      expanded.add(secretVal);
      const encoded = encodeURIComponent(secretVal);
      if (encoded.length >= 4) expanded.add(encoded);
      const plusEncoded = new URLSearchParams({ v: secretVal }).toString().slice(2);
      if (plusEncoded.length >= 4) expanded.add(plusEncoded);
    }
  }
  // Redact longest forms first so partial overlaps never leave trailing fragments.
  for (const candidate of [...expanded].sort((a, b) => b.length - a.length)) {
    safe = safe.split(candidate).join('[redacted]');
  }
  return safe;
}

function isAllowedHostHeader(hostHeader, boundHost) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) return false;
  const trimmed = hostHeader.trim();
  if (/[\s,@/\\]/.test(trimmed)) return false;
  const host = trimmed.replace(/^\[([^\]]+)\](:\d+)?$/, '$1').replace(/:\d+$/, '').toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === boundHost.toLowerCase();
}

function isAllowedOriginHeader(originHeader, corsOrigin) {
  if (!originHeader) return true;
  if (corsOrigin && originHeader === corsOrigin) return true;
  try {
    const u = new URL(originHeader);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
  } catch {
    return false;
  }
}

function readJsonBody(req, maxBytes = 16_384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Payload too large.'), { statusCode: 413 }));
        // Drain the request so the caller receives the 413 response.
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const body = text ? JSON.parse(text) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch {
        reject(Object.assign(new Error('Invalid JSON body.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function createOrderFlowServer(options = {}) {
  const env = options.env ?? process.env;
  const PORT = options.port !== undefined ? Number(options.port) : (Number(env.PORT) || 8787);
  const HOST = options.host ?? env.HOST ?? '127.0.0.1';
  const AUTH = options.auth ?? env.MF_BASIC_AUTH ?? '';
  const CORS_ORIGIN = options.corsOrigin ?? env.MF_CORS_ORIGIN ?? '';
  if (AUTH && !/^[^:]+:.{8,}$/.test(AUTH)) throw new Error('MF_BASIC_AUTH must be user:password, with a password of at least 8 characters.');
  const DATA_DIR = path.resolve(ROOT, options.dataDir ?? env.MF_DATA_DIR ?? 'server/data');
  const DIST = options.distDir ?? path.join(ROOT, 'dist');
  const BRAND_DIR = options.brandDir ?? path.join(ROOT, 'public/brand/underlyings');
  const logoService = options.logoService ?? createLogoService({
    brandDir: BRAND_DIR,
    // Older Flow cards cached unqualified symbols. Reuse them only when both
    // the shipped catalogue and the active provider identify the same listing.
    allowLegacyCache: (symbol, kind, exch) => {
      const original = catalogueBySymbol.get(symbol);
      const current = bySymbol.get(symbol);
      return original?.exch === exch && original.kind === kind && current?.exch === exch && current.kind === kind;
    },
    isAmbiguous: symbol => bySymbol.get(symbol) === null,
    cacheDir: path.join(DATA_DIR, 'logo-cache'),
    apiOrigin: options.logoApiOrigin ?? (env.MF_LOGO_API_ORIGIN || undefined),
    allowInsecureOriginForTest: Boolean(options.allowInsecureLogoOriginForTest),
    enableRemote: env.MF_LOGO_REMOTE !== '0' && options.enableRemoteLogos !== false,
    cacheTtlMs: options.logoCacheTtlMs,
    negativeTtlMs: options.logoNegativeTtlMs,
  });
  const log = options.log ?? ((...args) => console.log(new Date().toISOString(), ...args));

  const fallbackUniverse = options.universe ?? JSON.parse(fs.readFileSync(path.join(ROOT, 'public/underlyings.json'), 'utf8')).underlyings
    .filter(u => u && typeof u.symbol === 'string' && u.lot > 0)
    .map(u => ({ ...u, supported: true, hasOptions: true, hasFutures: true, source: 'catalogue' }));
  let universe = [...fallbackUniverse];
  // Preserve unqualified identifiers for old clients only while unambiguous.
  function indexSymbols(list) {
    const index = new Map();
    for (const u of list) index.set(u.symbol, index.has(u.symbol) ? null : u);
    return index;
  }
  const catalogueBySymbol = indexSymbols(fallbackUniverse);
  let bySymbol = indexSymbols(universe);
  const clientSymbol = u => bySymbol.get(u.symbol) ? u.symbol : u.exch + ':' + u.symbol;
  const encode = (u, chain, at) => encodeSeries({ ...u, symbol: clientSymbol(u) }, chain, at);
  let byKey = new Map(universe.map(u => [`${u.exch}:${u.symbol}`, u]));
  let dynamicInstruments = false;
  const findUnderlying = (symbol, exch = '') => {
    const cleanExch = typeof exch === 'string' ? exch.trim().toUpperCase() : '';
    if (symbol.includes(':')) {
      const exact = byKey.get(symbol);
      return !cleanExch || exact?.exch === cleanExch ? exact : undefined;
    }
    if (cleanExch) {
      const exact = byKey.get(`${cleanExch}:${symbol}`);
      return exact;
    }
    return bySymbol.get(symbol);
  };
  const configStore = options.configStore ?? createConfigStore(DATA_DIR);
  const flagged = options.provider ? undefined : ['recorded', 'archive'].find(id => process.argv.includes(`--${id}`));
  const envOverride = Boolean(options.provider || flagged || env.MF_PROVIDER);

  let currentConfig = envOverride
    ? { configured: true, providerId: flagged ?? env.MF_PROVIDER ?? 'demo', http: {}, secrets: {} }
    : configStore.load();
  let provider = options.provider ?? createProvider(
    universe,
    currentConfig.configured ? currentConfig.providerId : 'demo',
    currentConfig.configured && !envOverride ? providerEnvFromConfig(currentConfig, env) : env,
  );
  const now = () => (provider?.now ? provider.now() : Date.now());
  const scanDir = () => {
    if (provider.id !== 'http') return path.join(DATA_DIR, provider.id);
    const identity = envOverride ? [env.MF_HTTP_BASE_URL, env.MF_HTTP_CHAIN, env.MF_HTTP_DATA_KIND] : currentConfig.http;
    const scope = crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    return path.join(DATA_DIR, 'http', scope);
  };

  // ── Collector ─────────────────────────────────────────────────────────────

  const ladderCache = { session: '', bySymbol: new Map() };
  const state = {
    configured: Boolean(currentConfig.configured),
    ready: false,
    building: false,
    latestJson: null,
    latest: null,
    lastBuild: null,
    lastError: null,
    errorCode: null,
  };
  let scheduleTimer = null;
  let buildEpoch = 0;

  function connectionState() {
    if (!state.configured) return 'not_configured';
    if (state.errorCode) return state.errorCode;
    if (state.building && !state.latest) return 'connecting';
    if (provider.id === 'demo') return 'demo_mode';
    if (!state.ready) return 'connecting';
    if (!provider.alwaysLive && !isMarketSessionTime(Date.now())) return 'market_closed';
    if (!state.latest || state.latest.series.length === 0) return 'data_unavailable';
    return 'connected';
  }

  function readMinutes(date) {
    try { return JSON.parse(fs.readFileSync(path.join(scanDir(), date, 'index.json'), 'utf8')); } catch { return []; }
  }
  function storeMinute(date, at, json) {
    const dir = path.join(scanDir(), date);
    fs.mkdirSync(dir, { recursive: true });
    const hhmm = hhmmOf(at);
    fs.writeFileSync(path.join(dir, `${hhmm}.json`), json);
    const minutes = readMinutes(date).filter(entry => entry[0] !== hhmm);
    minutes.push([hhmm, at]);
    minutes.sort((a, b) => a[1] - b[1]);
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(minutes));
    return minutes;
  }

  function pruneOldDays(today) {
    const dir = scanDir();
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(entry) && entry < today) fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
    }
  }

  async function build() {
    if (!state.configured || !state.ready || state.building) return;
    const epoch = buildEpoch;
    const activeProvider = provider;
    state.building = true;
    const started = Date.now();
    const clock = now();
    const session = getLatestTradingSessionDate(new Date(clock));
    if (ladderCache.session !== session) { ladderCache.session = session; ladderCache.bySymbol.clear(); }
    const series = [];
    const ladders = {};
    const failed = [];
    let firstError = null;
    let cursor = 0;
    const activeUniverse = universe.filter(u => u.supported !== false && u.hasOptions !== false);
    const worker = async () => {
      while (cursor < activeUniverse.length && epoch === buildEpoch) {
        const u = activeUniverse[cursor++];
        try {
          const ladderKey = `${u.exch}:${u.symbol}`;
          let ladder = ladderCache.bySymbol.get(ladderKey);
          if (!ladder) {
            ladder = await activeProvider.expiries(u);
            if (epoch !== buildEpoch) return;
            if (ladder.length) ladderCache.bySymbol.set(ladderKey, ladder);
          }
          const live = filterLiveExpiries(ladder, clock);
          ladders[ladderKey] = live;
          if (!live[0]) continue;
          const chain = await activeProvider.optionChain(u, live[0]);
          const encoded = encode(u, { ...chain, expiry: chain.expiry || live[0] }, now());
          if (encoded && encoded.ks.length) series.push(encoded); else failed.push(u.symbol);
        } catch (error) {
          if (epoch !== buildEpoch) return;
          if (['token_expired', 'invalid_credentials', 'rate_limited'].includes(classifyProviderError(error))) {
            cursor = activeUniverse.length;
          }
          failed.push(u.symbol);
          firstError ??= redactErrorText(error, currentConfig.secrets);
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: WORKERS }, worker));
      if (epoch !== buildEpoch) return;
      if (!series.length) throw new Error(firstError ? `No underlying answered: ${firstError}` : 'No underlying answered.');
      const at = now();
      const sessionClose = !activeProvider.alwaysLive
        ? marketSessionBounds(Date.parse(session + 'T12:00:00+05:30')).close : undefined;
      const sorted = series.sort((a, b) => a.s.localeCompare(b.s));
      const minutes = isMarketSessionTime(at)
        ? storeMinute(session, at, JSON.stringify(marketFile({ at, date: session, sessionClose, series: sorted, minutes: [], ladders })))
        : readMinutes(session);
      const file = marketFile({ at, date: session, sessionClose, series: sorted, minutes, ladders });
      state.latest = file;
      state.latestJson = JSON.stringify(file);
      fs.mkdirSync(scanDir(), { recursive: true });
      fs.writeFileSync(path.join(scanDir(), 'latest.json'), state.latestJson);
      pruneOldDays(session);
      state.lastBuild = { at, ms: Date.now() - started, series: series.length, failed: failed.length, failedSymbols: failed.slice(0, 20), firstError };
      state.lastError = null;
      state.errorCode = null;
      log(`market file: ${series.length} series, ${failed.length} failed, ${Date.now() - started} ms${firstError ? ` (first error: ${firstError})` : ''}`);
    } catch (error) {
      if (epoch !== buildEpoch) return;
      log('market file failed:', redactErrorText(error, currentConfig.secrets));
      state.errorCode = classifyProviderError(error);
      state.lastError = { at: Date.now(), message: 'The data provider did not answer. The server log has the detail.' };
    } finally {
      if (epoch === buildEpoch) state.building = false;
    }
  }

  function schedule() {
    if (scheduleTimer) { clearTimeout(scheduleTimer); scheduleTimer = null; }
    if (!state.configured) return;
    const live = provider.alwaysLive || isMarketSessionTime(Date.now());
    const wait = live ? 60_000 - (Date.now() % 60_000) + 3_000 : 60 * 60_000;
    scheduleTimer = setTimeout(async () => { const epoch = buildEpoch; await build(); if (epoch === buildEpoch) schedule(); }, wait);
    scheduleTimer.unref?.();
  }

  async function syncUniverse(activeProvider = provider) {
    if (typeof activeProvider?.instruments === 'function') {
      try {
        const discovered = await activeProvider.instruments();
        if (activeProvider !== provider) return;
        if (Array.isArray(discovered) && discovered.length > 0) {
          const valid = discovered
            .filter(u => u && typeof u.symbol === 'string' && Number(u.lot) > 0)
            .map(u => ({
              ...u,
              supported: u.supported !== false,
              hasOptions: u.hasOptions !== false,
              hasFutures: u.hasFutures !== false,
              source: u.source ?? 'provider',
            }));
          if (valid.length > 0) {
            universe = valid;
            bySymbol = indexSymbols(universe);
            byKey = new Map(universe.map(u => [`${u.exch}:${u.symbol}`, u]));
            dynamicInstruments = true;
            return;
          }
        }
      } catch (err) {
        if (activeProvider !== provider) return;
        log('instrument discovery failed, using fallback catalogue:', redactErrorText(err, currentConfig.secrets));
      }
    }
    universe = [...fallbackUniverse];
    bySymbol = indexSymbols(universe);
    byKey = new Map(universe.map(u => [`${u.exch}:${u.symbol}`, u]));
    dynamicInstruments = false;
  }

  async function switchProvider(cfg) {
    if (scheduleTimer) { clearTimeout(scheduleTimer); scheduleTimer = null; }
    buildEpoch += 1;
    ladderCache.session = '';
    ladderCache.bySymbol.clear();
    futuresCache.clear();
    chainCache.clear();
    currentConfig = cfg;
    state.configured = Boolean(cfg.configured);
    state.ready = false;
    state.building = false;
    state.latest = null;
    state.latestJson = null;
    state.lastBuild = null;
    state.lastError = null;
    state.errorCode = null;

    universe = [...fallbackUniverse];
    bySymbol = indexSymbols(universe);
    byKey = new Map(universe.map(u => [u.exch + ':' + u.symbol, u]));
    dynamicInstruments = false;
    if (!state.configured) return;
    provider = createProvider(fallbackUniverse, cfg.providerId, providerEnvFromConfig(cfg, env));
    try {
      state.latestJson = fs.readFileSync(path.join(scanDir(), 'latest.json'), 'utf8');
      state.latest = JSON.parse(state.latestJson);
    } catch { /* no cached file for this provider */ }
    const epoch = buildEpoch;
    try {
      await provider.init?.();
      if (epoch !== buildEpoch) return;
      await syncUniverse(provider);
      if (epoch !== buildEpoch) return;
      state.ready = true;
    } catch (error) {
      if (epoch !== buildEpoch) return;
      state.errorCode = classifyProviderError(error);
      const safe = redactErrorText(error, cfg.secrets).slice(0, 300);
      state.lastError = { at: Date.now(), message: `Provider failed to start: ${safe}` };
      log(state.lastError.message);
      return;
    }
    void build().then(() => { if (epoch === buildEpoch) schedule(); });
  }

  async function testProviderConnection(candidateCfg) {
    const pid = candidateCfg.providerId;
    if (!Object.hasOwn(PROVIDERS, pid) || pid === 'template') {
      return { ok: false, connectionState: 'connection_failed', message: `Unsupported provider: ${pid}` };
    }
    const testEnv = providerEnvFromConfig(candidateCfg, env);
    const probe = createProvider(fallbackUniverse, pid, testEnv);
    try {
      await probe.init?.();
      const clock = probe.now ? probe.now() : Date.now();
      const samples = (await probe.instruments?.() ?? fallbackUniverse).filter(u => u.supported !== false && u.hasOptions !== false);
      const sampleU = samples.find(u => u.symbol === 'NIFTY') ?? samples[0];
      if (!sampleU) throw new Error('No underlying answered with supported options.');
      const expiries = await probe.expiries(sampleU);
      const live = filterLiveExpiries(expiries, clock);
      if (!live.length) {
        return { ok: false, connectionState: 'data_unavailable', message: `Connected to ${probe.label}, but no live option expiries were returned.` };
      }
      const chain = await probe.optionChain(sampleU, live[0]);
      if (!(chain?.spot > 0) || !chain?.strikes?.length) {
        return { ok: false, connectionState: 'data_unavailable', message: `Connected to ${probe.label}, but the option chain returned empty quotes.` };
      }
      const cs = pid === 'demo' ? 'demo_mode' : (!probe.alwaysLive && !isMarketSessionTime(Date.now()) ? 'market_closed' : 'connected');
      const hasOi = chain.strikes.some(s => (s.call?.oi ?? 0) > 0 || (s.put?.oi ?? 0) > 0);
      const hasGreeks = chain.strikes.some(s => s.call?.delta != null || s.put?.delta != null);
      const hasIv = chain.strikes.some(s => (s.call?.iv ?? 0) > 0 || (s.put?.iv ?? 0) > 0);
      return {
        ok: true,
        connectionState: cs,
        message: `Connected to ${probe.label}. Verified ${sampleU.symbol} (spot ${chain.spot}, ${chain.strikes.length} strikes).`,
        sample: { symbol: sampleU.symbol, spot: chain.spot, strikes: chain.strikes.length, expiry: live[0], hasOi, hasGreeks, hasIv },
      };
    } catch (error) {
      const code = classifyProviderError(error);
      const safe = redactErrorText(error, {
        ...candidateCfg.secrets,
        envUpstoxToken: env.UPSTOX_ACCESS_TOKEN,
        envHttpToken: env.MF_HTTP_TOKEN,
        envHttpHeaders: env.MF_HTTP_HEADERS,
      });
      return { ok: false, connectionState: code, message: safe.slice(0, 180) };
    }
  }

  // ── Futures, on demand ──────────────────────────────────────────────────────

  const futuresCache = new Map();
  async function futuresFor(symbol, session, exch = '') {
    const u = findUnderlying(symbol, exch);
    const key = `${u.exch}|${u.symbol}|${session}`;
    const held = futuresCache.get(key);
    const live = provider.alwaysLive || isMarketSessionTime(Date.now());
    if (held && (!live || Date.now() - held.at < FUTURES_KEEP_MS)) return held.value;
    const value = provider.futures(u, session).then(months => ({ symbol, session, months }));
    futuresCache.set(key, { at: Date.now(), value });
    value.catch(() => { if (futuresCache.get(key)?.value === value) futuresCache.delete(key); });
    if (futuresCache.size > 4000) futuresCache.delete(futuresCache.keys().next().value);
    return value;
  }

  // ── Option Chain, on demand (any live expiry) ───────────────────────────────

  const CHAIN_KEEP_MS = 30_000;
  const chainCache = new Map();
  async function chainFor(symbol, requestedExpiry, exch = '') {
    const u = findUnderlying(symbol, exch);
    const epoch = buildEpoch;
    const clock = now();
    const session = getLatestTradingSessionDate(new Date(clock));
    if (ladderCache.session !== session) { ladderCache.session = session; ladderCache.bySymbol.clear(); }
    const ladderKey = `${u.exch}:${u.symbol}`;
    let ladder = ladderCache.bySymbol.get(ladderKey);
    if (!ladder) {
      ladder = await provider.expiries(u);
      if (epoch !== buildEpoch) throw new Error('Provider changed.');
      if (ladder.length) ladderCache.bySymbol.set(ladderKey, ladder);
    }
    const liveExpiries = filterLiveExpiries(ladder, clock);
    if (!liveExpiries.length) return { symbol, session, expiries: [], expiry: null, series: null };
    if (requestedExpiry && !liveExpiries.includes(requestedExpiry)) return { symbol, session, expiries: liveExpiries, expiry: null, series: null };
    const expiry = requestedExpiry || liveExpiries[0];
    const key = `${u.exch}|${u.symbol}|${expiry}`;
    const held = chainCache.get(key);
    const live = provider.alwaysLive || isMarketSessionTime(Date.now());
    if (held && (!live || Date.now() - held.at < CHAIN_KEEP_MS)) return held.value;
    const value = provider.optionChain(u, expiry).then(chain => {
      if (chain.expiry && chain.expiry !== expiry) throw new Error('Requested expiry not available from this feed.');
      return {
        symbol, session, expiries: liveExpiries, expiry,
        series: encode(u, { ...chain, expiry }, now()),
      };
    });
    chainCache.set(key, { at: Date.now(), value });
    value.catch(() => { if (chainCache.get(key)?.value === value) chainCache.delete(key); });
    if (chainCache.size > 500) chainCache.delete(chainCache.keys().next().value);
    return value;
  }

  // ── HTTP ──────────────────────────────────────────────────────────────────

  const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': CORS_ORIGIN ? 'cross-origin' : 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    ...(CORS_ORIGIN ? { 'Access-Control-Allow-Origin': CORS_ORIGIN, Vary: 'Origin' } : {}),
  };

  function send(res, status, body, type = 'application/json', extra = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }

  function serveFile(res, file, cache = 'no-cache') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  const authDigest = AUTH ? crypto.createHash('sha256').update(AUTH).digest() : null;
  function authorised(req) {
    if (!authDigest) return true;
    const header = req.headers.authorization ?? '';
    if (!header.startsWith('Basic ')) return false;
    const given = crypto.createHash('sha256').update(Buffer.from(header.slice(6), 'base64').toString('utf8')).digest();
    return crypto.timingSafeEqual(given, authDigest);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(error => {
      log('request failed:', req.method, redactErrorText(error, currentConfig.secrets));
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong.' });
      else res.destroy();
    });
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  async function handle(req, res) {
    if (!authorised(req)) return send(res, 401, { error: 'Sign in.' }, 'application/json', { 'WWW-Authenticate': 'Basic realm="MarketFlow", charset="UTF-8"' });
    if (!isAllowedHostHeader(req.headers.host ?? req.headers[':authority'], HOST)) return send(res, 403, { error: 'Forbidden host.' });
    if (req.method === 'OPTIONS' && CORS_ORIGIN) return send(res, 204, '', 'text/plain', { 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Max-Age': '600' });
    let url;
    let p;
    try {
      url = new URL(req.url, 'http://localhost');
      p = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 400, { error: 'Bad request.' });
    }
    if (p.includes('\0')) return send(res, 400, { error: 'Bad request.' });

    const isConfigRoute = p === '/api/config' || p === '/api/config/test';
    if (!isConfigRoute && req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Use GET.' }, 'application/json', { Allow: 'GET, HEAD' });

    if (isConfigRoute) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (!isAllowedOriginHeader(req.headers.origin, CORS_ORIGIN) || !isAllowedOriginHeader(req.headers.referer, CORS_ORIGIN)) {
          return send(res, 403, { error: 'Cross-origin configuration requests are not allowed.' });
        }
        if (req.headers['x-requested-with'] !== 'OrderFlow') {
          return send(res, 403, { error: 'Missing required X-Requested-With header.' });
        }
      }
      if (p === '/api/config' && req.method === 'GET') {
        return send(res, 200, { ...configStore.toPublic(currentConfig), envOverride });
      }
      if (p === '/api/config' && req.method === 'PUT') {
        if (envOverride) return send(res, 409, { error: 'Provider is locked by environment or CLI flag.' });
        let body;
        try { body = await readJsonBody(req); } catch (e) { return send(res, e.statusCode || 400, { error: e.message }); }
        const providerId = typeof body.providerId === 'string' ? body.providerId : '';
        if (!Object.hasOwn(PROVIDERS, providerId) || providerId === 'template') return send(res, 400, { error: 'Unsupported provider.' });
        const nextSecrets = {};
        if (body.upstoxToken !== undefined) nextSecrets.upstoxToken = typeof body.upstoxToken === 'string' ? body.upstoxToken.trim() : '';
        if (body.httpToken !== undefined) nextSecrets.httpToken = typeof body.httpToken === 'string' ? body.httpToken.trim() : '';
        if (body.httpHeaders !== undefined) {
          const rawH = typeof body.httpHeaders === 'string' ? body.httpHeaders.trim() : '';
          if (rawH) {
            try { parseSafeHeaders(rawH); } catch (e) { return send(res, 400, { error: e.message || 'HTTP headers must be valid JSON.' }); }
          }
          nextSecrets.httpHeaders = rawH;
        }
        const changed = body.http?.baseUrl != null && String(body.http.baseUrl).trim() !== currentConfig.http?.baseUrl;
        if (changed) {
          nextSecrets.httpToken ??= '';
          nextSecrets.httpHeaders ??= '';
        }
        if (body.http != null && (typeof body.http !== 'object' || Array.isArray(body.http))) return send(res, 400, { error: 'Invalid HTTP configuration.' });
        if (body.http || (providerId === 'http' && body.configured !== false)) {
          try {
            const destination = body.http?.baseUrl ?? currentConfig.http?.baseUrl;
            if (destination || providerId === 'http') validateHttpBaseUrl(destination, { allowPrivate: env.MF_HTTP_ALLOW_PRIVATE === '1' });
            const publicFields = JSON.stringify(body.http ?? {});
            const secrets = { ...currentConfig.secrets, ...nextSecrets };
            if (redactErrorText(publicFields, secrets) !== publicFields) throw new Error('Keep credentials out of public connection fields.');
            for (const key of ['chainPath', 'expiriesPath', 'futuresPath']) {
              if (body.http?.[key]) validateHttpPath(body.http[key]);
            }
          } catch (e) { return send(res, 400, { error: e.message }); }
        }
        if (currentConfig.unreadable) return send(res, 409, { error: 'Cannot read saved credentials. Restore the matching configuration and key, or delete the damaged configuration first.' });
        const saved = configStore.save({
          configured: body.configured === false ? false : true,
          providerId,
          http: body.http && typeof body.http === 'object' ? {
            baseUrl: String(body.http.baseUrl ?? currentConfig.http?.baseUrl ?? '').trim(),
            expiriesPath: String(body.http.expiriesPath || '/expiries/{symbol}').trim(),
            chainPath: String(body.http.chainPath || '/chain/{symbol}?expiry={expiry}').trim(),
            futuresPath: String(body.http.futuresPath || '/futures/{symbol}?session={session}').trim(),
            rps: Math.max(1, Math.min(50, Number(body.http.rps) || 10)),
            label: String(body.http.label || 'Custom HTTP API').trim(),
            dataKind: ['live', 'delayed', 'recorded', 'reconstructed', 'simulated'].includes(body.http.dataKind) ? body.http.dataKind : 'live',
            fieldMap: sanitizeFieldMap(body.http.fieldMap),
          } : undefined,
          secrets: nextSecrets,
        });
        await switchProvider(saved);
        return send(res, 200, { ...configStore.toPublic(saved), connectionState: connectionState() });
      }
      if (p === '/api/config' && req.method === 'DELETE') {
        if (envOverride) return send(res, 409, { error: 'Provider is locked by environment or CLI flag.' });
        const cleared = configStore.clear();
        await switchProvider(cleared);
        return send(res, 200, { ...configStore.toPublic(cleared), connectionState: connectionState() });
      }
      if (p === '/api/config/test' && req.method === 'POST') {
        let body;
        try { body = await readJsonBody(req); } catch (e) { return send(res, e.statusCode || 400, { error: e.message }); }
        const stored = configStore.load();
        const changed = body.http?.baseUrl != null && String(body.http.baseUrl).trim() !== stored.http?.baseUrl;
        const candidate = {
          configured: true,
          providerId: typeof body.providerId === 'string' ? body.providerId : stored.providerId,
          http: {
            ...stored.http,
            ...(body.http && typeof body.http === 'object' ? { ...body.http, fieldMap: body.http.fieldMap !== undefined ? sanitizeFieldMap(body.http.fieldMap) : stored.http.fieldMap } : {}),
          },
          secrets: {
            upstoxToken: body.upstoxToken !== undefined ? String(body.upstoxToken).trim() : stored.secrets.upstoxToken,
            httpToken: body.httpToken !== undefined ? String(body.httpToken).trim() : changed ? '' : stored.secrets.httpToken,
            httpHeaders: body.httpHeaders !== undefined ? String(body.httpHeaders).trim() : changed ? '' : stored.secrets.httpHeaders,
          },
        };
        const result = await testProviderConnection(candidate);
        return send(res, 200, result);
      }
      return send(res, 405, { error: 'Method not allowed.' });
    }

    if (p === '/api/providers') {
      return send(res, 200, {
        activeProviderId: state.configured ? provider.id : null,
        connectionState: connectionState(),
        providers: PROVIDER_SPECS,
        brokerEvaluation: BROKER_EVALUATION,
      });
    }

    if (p === '/api/instruments') {
      const supported = universe.filter(u => u.supported !== false).length;
      return send(res, 200, {
        providerId: state.configured ? provider.id : null,
        dynamic: dynamicInstruments,
        total: universe.length,
        supported,
        instruments: universe.map(u => ({ ...u, symbol: clientSymbol(u) })),
      });
    }

    if (p === '/api/status') {
      const supportedList = universe.filter(u => u.supported !== false);
      const supportedCount = supportedList.length;
      const spec = PROVIDER_SPECS.find(s => s.id === provider.id);
      const dataKind = provider.dataKind ?? (provider.id === 'demo' ? 'simulated' : provider.alwaysLive ? 'recorded' : 'live');
      const hasMarketOi = state.latest?.series?.some(s => (s.r ?? []).some(row => Number(row[4]) > 0)) ?? null;
      const hasVendorDelta = state.latest?.series?.some(s => (s.r ?? []).some(row => row[17] != null)) ?? null;
      return send(res, 200, {
        ...(options.instanceId ? { instanceId: options.instanceId, pid: process.pid } : {}),
        configured: state.configured,
        connectionState: connectionState(),
        provider: state.configured ? {
          id: provider.id,
          label: provider.label,
          alwaysLive: Boolean(provider.alwaysLive),
          dataKind,
        } : null,
        ready: state.ready, clock: now(), session: getLatestTradingSessionDate(new Date(now())),
        market: state.latest ? { at: state.latest.t, date: state.latest.date, series: state.latest.series.length } : null,
        lastBuild: state.lastBuild && { at: state.lastBuild.at, series: state.lastBuild.series, failed: state.lastBuild.failed },
        lastError: state.lastError && { at: state.lastError.at, message: state.lastError.message },
        universe: universe.length,
        supportedUniverse: supportedCount,
        dynamicInstruments,
        capabilities: state.configured ? {
          exchanges: [...new Set(supportedList.map(u => u.exch).filter(Boolean))],
          stockCount: supportedList.filter(u => u.kind === 'stock').length,
          indexCount: supportedList.filter(u => u.kind === 'index').length,
          options: supportedList.some(u => u.hasOptions !== false),
          futures: supportedList.some(u => u.hasFutures !== false),
          candles: spec?.capabilities?.intradayCandles ? (dataKind === 'reconstructed' ? 'reconstructed' : dataKind === 'simulated' ? 'simulated' : 'observed') : false,
          openInterest: dataKind === 'simulated'
            ? 'simulated'
            : dataKind === 'reconstructed'
              ? 'eod_archive'
              : dataKind === 'recorded'
                ? 'recorded'
                : (hasMarketOi !== null ? hasMarketOi : (provider.id === 'http' ? 'optional' : true)),
          greeks: dataKind === 'simulated'
            ? 'simulated_model'
            : hasVendorDelta === true || spec?.capabilities?.optionGreeks === true
              ? 'vendor'
              : spec?.capabilities?.optionGreeks === 'model_fallback'
                ? 'model_fallback'
                : 'optional',
        } : null,
      });
    }

    if (p === '/api/market') {
      if (!state.configured) return send(res, 503, { error: 'No API or data provider is configured yet.' }, 'application/json', { 'Retry-After': '5' });
      if (!state.ready || state.errorCode || !state.latestJson) return send(res, 503, { error: state.lastError?.message ?? 'The first market file is still being built.' }, 'application/json', { 'Retry-After': '5' });
      return send(res, 200, state.latestJson);
    }
    if ((!state.configured || !state.ready) && /^\/api\/(?:market\/|futures(?:\/|$)|chain\/)/.test(p)) {
      return send(res, 503, { error: 'Connect a data provider first.' });
    }
    const minute = p.match(/^\/api\/market\/(\d{4}-\d{2}-\d{2})\/(\d{4})$/);
    if (minute) {
      const file = path.join(scanDir(), minute[1], `${minute[2]}.json`);
      return fs.existsSync(file) ? serveFile(res, file, 'no-store') : send(res, 404, { error: 'No such minute.' });
    }

    if (p === '/api/futures') {
      const current = getLatestTradingSessionDate(new Date(now()));
      const session = url.searchParams.get('session') ?? current;
      const exchParam = url.searchParams.get('exch') ?? '';
      if (session !== current) return send(res, 400, { error: `Only the current session (${current}) is served.` });
      const rawList = (url.searchParams.get('symbols') ?? '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
      const unique = [...new Set(rawList)].filter(s => /^(?:(?:NSE|BSE):)?[A-Z0-9&._-]{1,40}$/.test(s));
      if (!unique.length || unique.length > 25) return send(res, 400, { error: 'Provide 1 to 25 symbols.' });
      const results = {};
      const failed = [];
      await Promise.all(unique.map(async symbol => {
        const u = findUnderlying(symbol, exchParam);
        if (!u || u.supported === false || u.hasFutures === false) { results[symbol] = null; return; }
        try {
          const entry = await futuresFor(symbol, session, u.exch);
          results[symbol] = entry.months;
        } catch (error) {
          log(`futures batch ${symbol} failed:`, redactErrorText(error, currentConfig.secrets));
          failed.push(symbol);
        }
      }));
      return send(res, 200, { session, results, failed });
    }

    const chainMatch = p.match(/^\/api\/chain\/((?:(?:NSE|BSE):)?[A-Za-z0-9&._-]{1,40})$/);
    if (chainMatch) {
      if (!state.configured) return send(res, 503, { error: 'No API or data provider is configured yet.' }, 'application/json', { 'Retry-After': '5' });
      const symbol = chainMatch[1].toUpperCase();
      const exchParam = url.searchParams.get('exch') ?? '';
      const u = findUnderlying(symbol, exchParam);
      if (!u) return send(res, 404, { error: 'Unknown underlying.' });
      if (u.supported === false || u.hasOptions === false) {
        return send(res, 404, { error: `${symbol} options are not available on ${provider.label}.`, unsupported: true });
      }
      const requestedExpiry = url.searchParams.get('expiry');
      if (requestedExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(requestedExpiry)) return send(res, 400, { error: 'Invalid expiry format.' });
      try {
        return send(res, 200, await chainFor(symbol, requestedExpiry, u.exch));
      } catch (error) {
        log(`chain ${symbol} failed:`, redactErrorText(error, currentConfig.secrets));
        return send(res, 502, { error: 'The data provider did not answer for this option chain.' });
      }
    }

    const futures = p.match(/^\/api\/futures\/((?:(?:NSE|BSE):)?[A-Za-z0-9&._-]{1,40})$/);
    if (futures) {
      const symbol = futures[1].toUpperCase();
      const current = getLatestTradingSessionDate(new Date(now()));
      const session = url.searchParams.get('session') ?? current;
      const exchParam = url.searchParams.get('exch') ?? '';
      const u = findUnderlying(symbol, exchParam);
      if (!u) return send(res, 404, { error: 'Unknown underlying.' });
      if (u.supported === false || u.hasFutures === false) {
        return send(res, 404, { error: `${symbol} futures are not available on ${provider.label}.`, unsupported: true });
      }
      if (session !== current) return send(res, 400, { error: `Only the current session (${current}) is served.` });
      try {
        return send(res, 200, await futuresFor(symbol, session, u.exch));
      } catch (error) {
        log(`futures ${symbol} failed:`, redactErrorText(error, currentConfig.secrets));
        return send(res, 502, { error: 'The data provider did not answer for this underlying.' });
      }
    }

    if (p === '/api/logos/image') {
      const symbol = url.searchParams.get('symbol') ?? '';
      const kind = url.searchParams.get('kind') ?? 'stock';
      const exch = url.searchParams.get('exch') ?? '';
      const isin = url.searchParams.get('isin') ?? '';
      const refresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
      const remoteParam = url.searchParams.get('remote');
      const result = await logoService.resolve({
        symbol,
        kind,
        exch,
        isin,
        refresh,
        remote: remoteParam === '0' || remoteParam === 'false' ? false : undefined,
      });
      if (!result.ok) {
        if (result.status === 'bad_symbol') return send(res, 400, { error: 'Invalid logo symbol.' });
        // SymbolMark can render its own monogram when optional artwork is absent.
        if (url.searchParams.get('fallback') === 'monogram') return send(res, 204, '', 'text/plain');
        return send(res, 404, { error: 'Logo unavailable.', status: result.status });
      }
      const extraHeaders = {
        'X-Logo-Source': result.source,
        'Cache-Control': 'public, max-age=86400',
      };
      if (result.mime === 'image/svg+xml') {
        extraHeaders['Content-Security-Policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
      }
      return send(res, 200, result.buffer, result.mime, extraHeaders);
    }

    if (p === '/api/logos/audit') {
      return send(res, 200, logoService.auditUniverse(universe));
    }

    if (p === '/underlyings.json') return serveFile(res, path.join(ROOT, 'public/underlyings.json'), 'public, max-age=3600');

    if (fs.existsSync(DIST)) {
      const file = inside(DIST, p === '/' ? 'index.html' : p.slice(1));
      if (file && fs.existsSync(file) && fs.statSync(file).isFile()) return serveFile(res, file, p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      return serveFile(res, path.join(DIST, 'index.html'));
    }
    send(res, 404, { error: 'Not found. Run `npm run build` to serve the page from here, or `npm run dev`.' });
  }

  if (state.configured) {
    try {
      state.latestJson = fs.readFileSync(path.join(scanDir(), 'latest.json'), 'utf8');
      state.latest = JSON.parse(state.latestJson);
    } catch { /* first run */ }
  }

  return {
    server,
    state,
    build,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(PORT, HOST, async () => {
          server.off('error', reject);
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : PORT;
          log(`MarketFlow on http://${HOST.includes(':') ? `[${HOST}]` : HOST}:${boundPort} · ${state.configured ? `provider: ${provider.label} (${provider.id})` : 'not configured (awaiting setup)'} · ${universe.length} underlyings${AUTH ? ' · password on' : ''}`);
          if (!LOOPBACK.includes(HOST) && !AUTH) log('WARNING: listening beyond this machine with no password. Set MF_BASIC_AUTH=user:password, or put the server behind a proxy that signs people in.');
          if (!state.configured) {
            resolve(boundPort);
            return;
          }
          try {
            await provider.init?.();
            await syncUniverse(provider);
            state.ready = true;
          } catch (error) {
            state.errorCode = classifyProviderError(error);
            const safe = redactErrorText(error, currentConfig.secrets).slice(0, 300);
            state.lastError = { at: Date.now(), message: `Provider failed to start: ${safe}` };
            log(state.lastError.message);
            resolve(boundPort);
            return;
          }
          await build();
          schedule();
          resolve(boundPort);
        });
      });
    },
    close() {
      buildEpoch += 1;
      if (scheduleTimer) { clearTimeout(scheduleTimer); scheduleTimer = null; }
      return new Promise(resolve => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createOrderFlowServer();
  const stop = async () => { await app.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  void app.start();
}
