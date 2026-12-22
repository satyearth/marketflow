/**
 * HTTP: connect MarketFlow to a compatible JSON API with environment variables only.
 *
 *   MF_PROVIDER=http
 *   MF_HTTP_BASE_URL=http://127.0.0.1:9000        (required)
 *   MF_HTTP_TOKEN=...                              (optional: sent as Authorization: Bearer …)
 *   MF_HTTP_HEADERS={"x-api-key":"..."}            (optional: any extra headers, as JSON)
 *   MF_HTTP_EXPIRIES=/expiries/{symbol}            (optional: the three paths, as templates)
 *   MF_HTTP_CHAIN=/chain/{symbol}?expiry={expiry}
 *   MF_HTTP_FUTURES=/futures/{symbol}?session={session}
 *   MF_HTTP_MAP=./my-api-map.mjs                   (optional: reshape another API's JSON)
 *   MF_HTTP_RPS=10                                 (optional: requests per second, default 10)
 *
 * Templates take {symbol}, {exch}, {kind}, {apiKey}, {expiry} and {session}.
 *
 * Two ways to use it:
 *
 *   1. Your API already answers in MarketFlow's shapes (server/providers/types.mjs):
 *      set MF_HTTP_BASE_URL (and the paths if yours differ). Done.
 *   2. Your API answers in its own shapes: write a small map module with up to
 *      three functions that turn its JSON into ours, and point MF_HTTP_MAP at
 *      it. See examples/http-map.example.mjs. No provider code to write.
 *
 * Either way the answers are normalised and checked: ISO dates and epoch
 * seconds become epoch milliseconds, missing option fields remain unavailable,
 * candles are sorted ascending, `{ data: … }` / `{ result: … }` wrappers are
 * unwrapped. Run
 * `MF_PROVIDER=http npm run check:provider` to see what still needs fixing.
 */
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_PATHS = {
  expiries: '/expiries/{symbol}',
  chain: '/chain/{symbol}?expiry={expiry}',
  futures: '/futures/{symbol}?session={session}',
};

/** Fill a path template; every value is URL-encoded. */
export function fillTemplate(template, values) {
  return template.replace(/\{(\w+)\}/g, (whole, key) => (values[key] == null ? whole : encodeURIComponent(String(values[key]))));
}

/** Epoch ms from epoch ms, epoch seconds or an ISO string. */
export function toMs(value) {
  if (value == null || !['number', 'string'].includes(typeof value) || !String(value).trim()) return null;
  if (typeof value === 'number') return value > 0 && value <= 8.64e15 ? (value < 1e11 ? value * 1000 : value) : null;
  const n = Number(value);
  if (Number.isFinite(n)) return toMs(n);
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

const numOr = (value, fallback) => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
};

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/** Safely read a shallow or dotted path without prototype traversal. */
function getPath(obj, dotPath) {
  if (!obj || typeof obj !== 'object' || typeof dotPath !== 'string' || !dotPath.trim()) return undefined;
  let cur = obj;
  for (const part of dotPath.split('.')) {
    if (!part || FORBIDDEN_SEGMENTS.has(part) || cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

const pickField = (obj, customKey, fallbacks) => {
  if (!obj || typeof obj !== 'object') return undefined;
  if (customKey) {
    const v = customKey.includes('.') ? getPath(obj, customKey) : obj[customKey];
    if (v !== undefined) return v;
  }
  for (const k of fallbacks) {
    if (obj[k] !== undefined) return obj[k];
  }
  return undefined;
};

/** `{ data: … }` and `{ result: … }` wrappers, or custom fieldMap.dataPath. */
const unwrap = (json, fieldMap = null) => {
  if (fieldMap?.dataPath) {
    const inner = getPath(json, fieldMap.dataPath);
    if (inner !== undefined) return inner;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return json;
  if ('data' in json) return json.data;
  if ('result' in json) return json.result;
  return json;
};
const isoDate = value => {
  if (typeof value !== 'string') return null;
  const m = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!m) return null;
  const ms = Date.parse(m[1]);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === m[1] ? m[1] : null;
};

export function normaliseExpiries(json, fieldMap = null) {
  const list = unwrap(json, fieldMap);
  const customArr = fieldMap?.expiriesKey ? pickField(list, fieldMap.expiriesKey, ['expiries']) : undefined;
  const raw = Array.isArray(customArr) ? customArr : Array.isArray(list) ? list : list?.expiries ?? [];
  return [...new Set(raw.map(isoDate).filter(Boolean))].sort();
}

function normaliseLeg(leg, fm = null) {
  if (!leg || typeof leg !== 'object') return undefined;
  const ltp = numOr(pickField(leg, fm?.ltpKey, ['ltp', 'last_price', 'lastPrice', 'close']), null);
  return {
    ltp,
    prevClose: numOr(pickField(leg, fm?.prevCloseKey, ['prevClose', 'prev_close', 'close_price']), null),
    oi: numOr(pickField(leg, fm?.oiKey, ['oi', 'openInterest', 'open_interest']), null),
    prevOi: numOr(pickField(leg, fm?.prevOiKey, ['prevOi', 'prev_oi']), null),
    volume: numOr(pickField(leg, fm?.volumeKey, ['volume', 'vol']), null),
    prevVolume: numOr(leg.prevVolume, null),
    avgPrice: numOr(leg.avgPrice ?? leg.average_price ?? leg.vwap, ltp),
    avgPriceEstimated: (leg.avgPrice ?? leg.average_price ?? leg.vwap) == null,
    iv: numOr(pickField(leg, fm?.ivKey, ['iv', 'impliedVolatility']), null),
    bid: numOr(leg.bid ?? leg.bidPrice ?? leg.bid_price, null),
    ask: numOr(leg.ask ?? leg.askPrice ?? leg.ask_price, null),
    bidQty: numOr(leg.bidQty ?? leg.bid_qty, null),
    askQty: numOr(leg.askQty ?? leg.ask_qty, null),
    dayHigh: numOr(leg.dayHigh ?? leg.high, null),
    dayLow: numOr(leg.dayLow ?? leg.low, null),
    lastTradeAt: toMs(leg.lastTradeAt),
    delta: numOr(pickField(leg, fm?.deltaKey, ['delta']), null),
  };
}

export function normaliseChain(json, expiry, fieldMap = null) {
  const c = unwrap(json, fieldMap) ?? {};
  const rawStrikes = pickField(c, fieldMap?.strikesKey, ['strikes', 'records']) ?? [];
  const strikes = (Array.isArray(rawStrikes) ? rawStrikes : [])
    .map(row => ({
      strike: numOr(pickField(row, fieldMap?.strikeKey, ['strike', 'strike_price', 'strikePrice']), NaN),
      call: normaliseLeg(pickField(row, fieldMap?.callKey, ['call', 'CE', 'ce']), fieldMap),
      put: normaliseLeg(pickField(row, fieldMap?.putKey, ['put', 'PE', 'pe']), fieldMap),
    }))
    .filter(row => row.strike > 0 && Number.isFinite(row.strike) && (row.call || row.put))
    .sort((a, b) => a.strike - b.strike);
  return {
    expiry: isoDate(c.expiry) ?? expiry,
    at: toMs(c.at),
    spot: numOr(pickField(c, fieldMap?.spotKey, ['spot', 'underlying_price', 'underlyingValue', 'ltp']), 0),
    prevClose: numOr(pickField(c, fieldMap?.prevCloseKey, ['prevClose', 'prev_close']), null),
    atm: numOr(c.atm, null),
    strikes,
  };
}

export function normaliseFutures(json, fieldMap = null) {
  const list = unwrap(json, fieldMap);
  const customMonths = fieldMap?.futuresMonthsKey ? pickField(list, fieldMap.futuresMonthsKey, ['months']) : undefined;
  const raw = Array.isArray(customMonths) ? customMonths : Array.isArray(list) ? list : list?.months ?? [];
  return (Array.isArray(raw) ? raw : []).filter(Boolean)
    .map(month => ({
      date: isoDate(pickField(month, fieldMap?.futuresDateKey, ['date', 'expiry'])),
      prevClose: numOr(month.prevClose ?? month.prev_close, null),
      prevOi: numOr(month.prevOi ?? month.prev_oi, null),
      volume: numOr(month.volume, null),
      candles: (pickField(month, fieldMap?.candlesKey, ['candles']) ?? [])
        .filter(Boolean).map(c => (Array.isArray(c)
          // [time, close, oi] or OHLC rows [time, open, high, low, close, volume, oi]
          ? { at: toMs(c[0]), close: numOr(c.length >= 5 ? c[4] : c[1], NaN), oi: numOr(c.length === 3 ? c[2] : c[6], null) }
          : { at: toMs(c.at ?? c.time ?? c.timestamp), close: numOr(c.close, NaN), oi: numOr(c.oi, null) }))
        .filter(c => c.at != null && c.close > 0 && Number.isFinite(c.close) && c.oi != null && c.oi >= 0)
        .sort((a, b) => a.at - b.at),
    }))
    .filter(month => month.date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 3);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const FORBIDDEN_HEADER_NAMES = new Set([
  '__proto__', 'constructor', 'prototype', 'host', 'content-length',
  'transfer-encoding', 'connection', 'keep-alive', 'upgrade', 'te', 'trailer',
]);
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function stripIpv6Brackets(rawHost) {
  return String(rawHost || '').trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
}

function parseIpv4Octets(host) {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isIpv4MappedIpv6(host) {
  return /^::ffff:/i.test(host);
}

function isAlwaysBlockedIpOrHost(rawHost) {
  const host = stripIpv6Brackets(rawHost);
  if (!host) return true;
  if (host === '0.0.0.0' || host === '::' || host === 'metadata' || host === 'metadata.google.internal' || host.endsWith('.internal')) {
    return true;
  }
  if (isIpv4MappedIpv6(host)) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return true;
  const v4 = parseIpv4Octets(host);
  if (v4) {
    const [a, b] = v4;
    if (a === 0 || (a === 169 && b === 254)) return true;
  }
  return false;
}

/** Return true for loopback IP literals (127.0.0.0/8 or ::1). */
function isLoopbackIp(rawHost) {
  const host = stripIpv6Brackets(rawHost);
  if (host === '::1') return true;
  const v4 = parseIpv4Octets(host);
  return Boolean(v4 && v4[0] === 127);
}

/**
 * Return true for RFC 1918, CGNAT (100.64.0.0/10), and IPv6 ULA (fc00::/7) literals.
 */
export function isPrivateIpAddress(rawHost) {
  const host = stripIpv6Brackets(rawHost);
  const v4 = parseIpv4Octets(host);
  if (v4) {
    const [a, b] = v4;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(host) && /^f[cd][0-9a-f]{2}:/i.test(host)) return true;
  return false;
}

/**
 * Create a Node `net.connect` / `http.request` lookup function pinned to a
 * single pre-validated `{ address, family }` record so the socket connects to
 * the exact IP that passed SSRF validation without a second DNS query.
 */
export function createPinnedLookup(pinned) {
  return (_hostname, opts, cb) => {
    const callback = typeof opts === 'function' ? opts : cb;
    const all = typeof opts === 'object' && opts !== null && Boolean(opts.all);
    if (all) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
    } else {
      callback(null, pinned.address, pinned.family);
    }
  };
}

/**
 * Resolve and validate a non-loopback host against SSRF rules once per request
 * attempt. Returns `{ address, family }` to pin on the outgoing socket, or
 * `null` for explicitly authorized loopback bridges.
 */
export async function resolveAndValidateHost(rawUrl, options = {}) {
  const allowPrivate = Boolean(options.allowPrivate);
  const lookup = options.lookup ?? ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
  const parsed = typeof rawUrl === 'string' ? new URL(rawUrl) : rawUrl;
  const hostname = stripIpv6Brackets(parsed.hostname);
  if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) || LOOPBACK_HOSTS.has(hostname)) return null;
  if (isAlwaysBlockedIpOrHost(hostname)) {
    throw new Error('Link-local, cloud metadata, and unspecified hosts (169.254.x.x / 0.0.0.0) are not allowed.');
  }
  const literalFamily = net.isIP(hostname);
  if (literalFamily) {
    if (!allowPrivate && isPrivateIpAddress(hostname)) {
      throw new Error('Private or internal network IP addresses are not allowed. Set MF_HTTP_ALLOW_PRIVATE=1 to allow LAN bridges.');
    }
    return { address: hostname, family: literalFamily };
  }
  const records = await lookup(hostname);
  const list = Array.isArray(records) ? records : records ? [records] : [];
  const validated = [];
  for (const record of list) {
    const addr = typeof record === 'string' ? record : record?.address;
    if (!addr) continue;
    if (isAlwaysBlockedIpOrHost(addr)) {
      throw new Error('Host resolved to a blocked link-local, metadata, or unspecified address.');
    }
    if (isLoopbackIp(addr)) {
      throw new Error('Remote host resolved to a loopback address (possible DNS rebinding).');
    }
    if (!allowPrivate && isPrivateIpAddress(addr)) {
      throw new Error('Remote host resolved to a private network address. Set MF_HTTP_ALLOW_PRIVATE=1 to allow LAN bridges.');
    }
    const family = (typeof record === 'object' && record !== null && (record.family === 4 || record.family === 6))
      ? record.family
      : net.isIP(addr);
    if (!family) {
      throw new Error('Host resolved to an invalid IP address.');
    }
    validated.push({ address: addr, family });
  }
  if (validated.length === 0) {
    throw new Error('Host did not resolve to any valid IP address.');
  }
  return validated[0];
}

/**
 * Post-DNS SSRF defense for non-loopback hostnames.
 * Rejects any resolved address that is metadata/link-local/unspecified,
 * loopback (to block DNS rebinding), or private/CGNAT/ULA (unless allowPrivate).
 */
export async function assertSafeResolvedHost(rawUrl, options = {}) {
  await resolveAndValidateHost(rawUrl, options);
}

const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/**
 * Perform an HTTP/HTTPS GET using Node built-ins with a pinned DNS lookup
 * function (eliminating DNS-rebinding TOCTOU between validation and connect),
 * manual redirect handling (3xx responses returned unfollowed), TLS SNI, and
 * certificate validation preserved.
 */
export function pinnedHttpRequest(rawUrl, init = {}, pinned = null, options = {}) {
  const parsedUrl = typeof rawUrl === 'string' ? new URL(rawUrl) : rawUrl;
  const isHttps = parsedUrl.protocol === 'https:';
  const mod = isHttps ? https : http;
  const maxBytes = typeof options.maxBytes === 'number' && options.maxBytes > 0
    ? options.maxBytes
    : DEFAULT_MAX_RESPONSE_BYTES;
  const bareHostname = stripIpv6Brackets(parsedUrl.hostname);

  const reqOpts = {
    method: init.method || 'GET',
    headers: init.headers || {},
    agent: false,
    ...(init.signal ? { signal: init.signal } : {}),
    ...(pinned ? { lookup: createPinnedLookup(pinned) } : {}),
    ...(isHttps && !net.isIP(bareHostname) ? { servername: bareHostname } : {}),
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (val) => { if (!settled) { settled = true; resolve(val); } };
    const finishReject = (err) => { if (!settled) { settled = true; reject(err); } };

    let req;
    try {
      req = mod.request(parsedUrl, reqOpts, (res) => {
        const status = res.statusCode ?? 0;
        const statusText = res.statusMessage ?? '';
        const resHeaders = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) {
            for (const item of v) resHeaders.append(k, item);
          } else {
            resHeaders.set(k, String(v));
          }
        }

        // Never read body or follow redirects on 3xx responses.
        if (status >= 300 && status < 400) {
          res.resume();
          finishResolve({
            ok: false,
            status,
            statusText,
            headers: resHeaders,
            bodyUsed: true,
            async text() { return ''; },
            async json() { return {}; },
          });
          return;
        }

        const contentLength = Number(res.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          res.destroy();
          req.destroy();
          finishReject(new Error('Response body exceeds maximum allowed size.'));
          return;
        }

        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > maxBytes) {
            res.destroy();
            req.destroy();
            finishReject(new Error('Response body exceeds maximum allowed size.'));
            return;
          }
          chunks.push(buf);
        });
        res.on('end', () => {
          const bodyText = Buffer.concat(chunks, total).toString('utf8');
          finishResolve({
            ok: status >= 200 && status < 300,
            status,
            statusText,
            headers: resHeaders,
            bodyUsed: false,
            async text() {
              this.bodyUsed = true;
              return bodyText;
            },
            async json() {
              this.bodyUsed = true;
              return JSON.parse(bodyText);
            },
          });
        });
        res.on('error', finishReject);
      });
    } catch (err) {
      finishReject(err);
      return;
    }

    req.on('error', finishReject);
    req.end();
  });
}

export function parseSafeHeaders(rawHeaders) {
  if (!rawHeaders) return {};
  let parsed;
  try {
    parsed = JSON.parse(rawHeaders);
  } catch {
    throw new Error('MF_HTTP_HEADERS must be JSON, e.g. {"x-api-key":"..."}');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('MF_HTTP_HEADERS must be a JSON object of header key/value pairs.');
  }
  const safe = {};
  for (const [k, v] of Object.entries(parsed)) {
    const key = String(k).trim();
    const lower = key.toLowerCase();
    if (!key || FORBIDDEN_HEADER_NAMES.has(lower) || !HEADER_NAME_RE.test(key)) {
      throw new Error('Invalid or forbidden header name.');
    }
    if (typeof v !== 'string' || /[\r\n\0]/.test(v)) {
      throw new Error('Invalid header value.');
    }
    safe[key] = v;
  }
  return safe;
}

function parseRetryAfterMs(headersObj) {
  const raw = headersObj && typeof headersObj.get === 'function' ? headersObj.get('retry-after') : null;
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(5_000, Math.max(100, Math.round(secs * 1000)));
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.min(5_000, Math.max(100, at - Date.now()));
  return null;
}

export function validateHttpBaseUrl(rawUrl, options = {}) {
  const allowPrivate = Boolean(options.allowPrivate);
  if (!rawUrl) throw new Error('Set MF_HTTP_BASE_URL to your API (see docs/PROVIDERS.md).');
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw new Error('Base URL must be a valid http(s) URL.'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed for Custom HTTP connections.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Do not embed credentials inside URLs. Use Token or Headers fields instead.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (isAlwaysBlockedIpOrHost(hostname)) {
    throw new Error('Link-local, cloud metadata, and unspecified hosts (169.254.x.x / 0.0.0.0) are not allowed.');
  }
  if (!allowPrivate && isPrivateIpAddress(hostname)) {
    throw new Error('Private or internal network IP addresses are not allowed. Set MF_HTTP_ALLOW_PRIVATE=1 to allow LAN bridges.');
  }
  if (parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(hostname) && !(allowPrivate && isPrivateIpAddress(hostname))) {
    throw new Error('Remote API endpoints must use https:// (plain http:// is restricted to localhost/127.0.0.1).');
  }
  if (parsed.search || parsed.hash) throw new Error('Base URL must not contain a query or fragment. Use headers for credentials.');
  return parsed.href.replace(/\/+$/, '');
}

export function validateHttpPath(template) {
  if (typeof template !== 'string' || !/^\/(?![\/\\])/.test(template) || /[\\#\s]/.test(template)
    || /[?&](?:access_token|token|api[_-]?key|password|secret|authorization)=/i.test(decodeURIComponent(template))) {
    throw new Error('Use a relative path starting with / and put credentials in headers only.');
  }
}

async function isTokenExpiredResponse(response) {
  if (response.status !== 401) return false;
  if (/expired/i.test(response.statusText || '')) return true;
  if (typeof response.text !== 'function' || response.bodyUsed) return false;
  try {
    const raw = (await response.text()).slice(0, 4096);
    if (!raw) return false;
    try {
      const json = JSON.parse(raw);
      const candidates = [];
      if (json && typeof json === 'object') {
        for (const k of ['error', 'message', 'detail', 'error_description', 'code', 'status']) {
          if (typeof json[k] === 'string') candidates.push(json[k]);
        }
        if (Array.isArray(json.errors)) {
          for (const item of json.errors.slice(0, 5)) {
            if (typeof item === 'string') candidates.push(item);
            else if (item && typeof item === 'object') {
              if (typeof item.message === 'string') candidates.push(item.message);
              if (typeof item.errorCode === 'string') candidates.push(item.errorCode);
              if (typeof item.code === 'string') candidates.push(item.code);
            }
          }
        }
      }
      return candidates.some(text => /expired/i.test(text));
    } catch {
      return /\btoken\b[\s\S]{0,40}\bexpired\b|\bexpired\b[\s\S]{0,40}\btoken\b/i.test(raw);
    }
  } catch {
    return false;
  }
}

export function createHttpProvider(universe, env = process.env, fetcher = globalThis.fetch, options = {}) {
  const allowPrivate = env.MF_HTTP_ALLOW_PRIVATE === '1';
  const dnsLookup = options.lookup;
  const pinnedRequest = options.pinnedRequest ?? pinnedHttpRequest;
  let base = (env.MF_HTTP_BASE_URL || '').replace(/\/+$/, '');
  const paths = {
    expiries: env.MF_HTTP_EXPIRIES || DEFAULT_PATHS.expiries,
    chain: env.MF_HTTP_CHAIN || DEFAULT_PATHS.chain,
    futures: env.MF_HTTP_FUTURES || DEFAULT_PATHS.futures,
  };
  const perSecond = Math.min(50, Math.max(1, Math.floor(numOr(env.MF_HTTP_RPS, 10))));
  let map = {};
  let fieldMap = null;
  if (env.MF_HTTP_FIELD_MAP) {
    try {
      const parsed = JSON.parse(env.MF_HTTP_FIELD_MAP);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fieldMap = parsed;
    } catch { /* validated in init */ }
  }

  const headers = { Accept: 'application/json' };
  if (env.MF_HTTP_TOKEN) headers.Authorization = `Bearer ${env.MF_HTTP_TOKEN}`;

  // A token bucket: at most `perSecond` requests in any second.
  const stamps = [];
  async function slot() {
    for (;;) {
      const now = Date.now();
      while (stamps.length && now - stamps[0] >= 1000) stamps.shift();
      if (stamps.length < perSecond) { stamps.push(now); return; }
      await new Promise(resolve => setTimeout(resolve, 1000 - (now - stamps[0]) + 5));
    }
  }

  const TIMEOUT_MS = 20_000;
  const RETRIES = 2;

  async function get(template, u, extra = {}) {
    const url = base + fillTemplate(template, { symbol: u.symbol, exch: u.exch, kind: u.kind, apiKey: u.apiKey, ...extra });
    const parsedUrl = new URL(url);
    if (parsedUrl.origin !== new URL(base).origin) throw new Error('Endpoint must stay on the configured API origin.');
    // Use the DNS-pinned Node http/https transport for real requests to eliminate DNS-rebinding TOCTOU.
    // Keep custom/mocked fetcher paths working for unit tests using synthetic hostnames.
    const usePinnedTransport = fetcher === globalThis.fetch;
    let lastError;
    let nextDelayMs = null;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (attempt > 0) {
        await new Promise(resolve => setTimeout(resolve, nextDelayMs ?? (200 * 3 ** (attempt - 1))));
        nextDelayMs = null;
      }
      await slot();
      try {
        const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
        let response;
        if (usePinnedTransport) {
          // Re-resolve and validate destination on EVERY attempt (including retries).
          const pinned = await resolveAndValidateHost(parsedUrl, { allowPrivate, lookup: dnsLookup });
          response = await pinnedRequest(parsedUrl, { headers, ...(signal ? { signal } : {}) }, pinned);
        } else {
          response = await fetcher(url, { headers, redirect: 'manual', ...(signal ? { signal } : {}) });
        }
        if (response.status >= 300 && response.status < 400) {
          throw new Error('3xx redirect blocked to protect API credentials.');
        }
        if (response.ok) {
          if (typeof response.text === 'function') {
            const rawText = await response.text();
            try {
              return JSON.parse(rawText);
            } catch {
              throw new Error('Invalid JSON response from the configured endpoint.');
            }
          }
          return response.json();
        }
        nextDelayMs = response.status === 429 || response.status === 503 ? parseRetryAfterMs(response.headers) : null;
        const expired = await isTokenExpiredResponse(response);
        lastError = new Error(`${response.status} ${expired ? 'token expired' : 'from HTTP provider'}`.trim());
        if (response.status !== 429 && response.status < 500) throw lastError;
      } catch (err) {
        lastError = err;
        if (err instanceof Error && (err.message.startsWith('Invalid JSON response') || /DNS rebinding|blocked link-local|private network address|Link-local, cloud metadata|not allowed|did not resolve|exceeds maximum allowed size/i.test(err.message) || (/^(3xx|\d{3}\s)/.test(err.message) && !/^(429|5\d\d)\s/.test(err.message)))) throw err;
      }
    }
    throw lastError;
  }

  const validKinds = new Set(['live', 'delayed', 'recorded', 'reconstructed', 'simulated']);
  const dataKind = validKinds.has(env.MF_HTTP_DATA_KIND) ? env.MF_HTTP_DATA_KIND : 'live';

  return {
    id: 'http',
    label: env.MF_HTTP_LABEL || 'Your API',
    dataKind,

    async init() {
      base = validateHttpBaseUrl(env.MF_HTTP_BASE_URL || '', { allowPrivate });
      for (const template of [...Object.values(paths), env.MF_HTTP_INSTRUMENTS].filter(Boolean)) validateHttpPath(template);
      if (env.MF_HTTP_HEADERS) {
        Object.assign(headers, parseSafeHeaders(env.MF_HTTP_HEADERS));
      }
      if (env.MF_HTTP_FIELD_MAP) {
        try {
          const parsed = JSON.parse(env.MF_HTTP_FIELD_MAP);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fieldMap = parsed;
        } catch {
          throw new Error('Custom HTTP field mapping must be valid JSON.');
        }
      }
      if (env.MF_HTTP_MAP) {
        const mod = await import(pathToFileURL(path.resolve(env.MF_HTTP_MAP)).href);
        map = mod.default ?? mod;
      }
    },

    ...(env.MF_HTTP_INSTRUMENTS ? {
      async instruments() {
        const dummy = { symbol: 'ALL', exch: 'ALL', kind: 'all', apiKey: 'ALL' };
        const json = await get(env.MF_HTTP_INSTRUMENTS, dummy);
        const raw = unwrap(map.instruments ? map.instruments(json) : json);
        const rows = Array.isArray(raw) ? raw : raw?.instruments ?? [];
        const cat = new Map(universe.map(u => [u.exch + ':' + u.symbol, u]));
        const out = rows
          .filter(r => r && typeof r.symbol === 'string')
          .map(r => {
            const sym = r.symbol.toUpperCase();
            const exch = String(r.exch || universe.find(u => u.symbol === sym)?.exch || 'NSE').toUpperCase();
            const baseU = cat.get(exch + ':' + sym);
            const kind = r.kind === 'index' || baseU?.kind === 'index' ? 'index' : 'stock';
            return {
              ...(baseU ?? {}),
              symbol: sym,
              name: r.name ?? baseU?.name ?? sym,
              apiKey: r.apiKey ?? baseU?.apiKey ?? `${exch}:${sym}`,
              lot: numOr(r.lot, baseU?.lot ?? null),
              kind,
              exch,
              sector: kind === 'index' ? undefined : (r.sector ?? baseU?.sector ?? 'other'),
              expiries: Array.isArray(r.expiries) ? r.expiries : baseU?.expiries,
              hasOptions: r.hasOptions ?? true,
              hasFutures: r.hasFutures ?? true,
              supported: r.supported ?? true,
              source: 'provider',
            };
          });
        return out.length ? out : universe;
      },
    } : {}),

    async expiries(u) {
      const json = await get(paths.expiries, u);
      return normaliseExpiries(map.expiries ? map.expiries(json, u) : json, fieldMap);
    },

    async optionChain(u, expiry) {
      const json = await get(paths.chain, u, { expiry });
      const chain = normaliseChain(map.optionChain ? map.optionChain(json, u, expiry) : json, expiry, fieldMap);
      if (chain.expiry !== expiry) throw new Error('Provider returned a different expiry.');
      return chain;
    },

    async futures(u, session) {
      const json = await get(paths.futures, u, { session });
      return normaliseFutures(map.futures ? map.futures(json, u, session) : json, fieldMap);
    },
  };
}
