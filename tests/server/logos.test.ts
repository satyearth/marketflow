// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOrderFlowServer } from '../../server/index.mjs';
import { createLogoService, validateImageBuffer } from '../../server/logos.mjs';

const VALID_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="4" fill="#2563EB"/></svg>';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

describe('validateImageBuffer security checks', () => {
  it('accepts clean SVG and PNG buffers and rejects active XSS or mismatched payloads', () => {
    expect(validateImageBuffer(Buffer.from(VALID_SVG), 'image/svg+xml; charset=utf-8')).toBe('image/svg+xml');
    expect(validateImageBuffer(PNG_MAGIC, 'image/png')).toBe('image/png');

    expect(validateImageBuffer(Buffer.from('<svg><script>alert(1)</script></svg>'), 'image/svg+xml')).toBeNull();
    expect(validateImageBuffer(Buffer.from('<svg onload="alert(1)"><rect width="10" height="10"/></svg>'), 'image/svg+xml')).toBeNull();
    expect(validateImageBuffer(Buffer.from('<svg><foreignObject><div>x</div></foreignObject></svg>'), 'image/svg+xml')).toBeNull();
    expect(validateImageBuffer(Buffer.from('<!DOCTYPE svg><svg><rect width="10" height="10"/></svg>'), 'image/svg+xml')).toBeNull();
    expect(validateImageBuffer(Buffer.from('<svg><image href="https://evil.test/x.png"/></svg>'), 'image/svg+xml')).toBeNull();
    expect(validateImageBuffer(Buffer.from('<html><body>not a logo</body></html>'), 'image/svg+xml')).toBeNull();
    expect(validateImageBuffer(Buffer.from(VALID_SVG), 'text/html')).toBeNull();
    expect(validateImageBuffer(PNG_MAGIC, 'image/svg+xml')).toBeNull();
  });
});

describe('createLogoService caching, priority, security & server routes', () => {
  let rootDir: string;
  let brandDir: string;
  let cacheDir: string;
  let mockApiServer: http.Server;
  let mockOrigin: string;
  let upstreamHits: string[] = [];
  let seenHeaders: http.IncomingHttpHeaders[] = [];
  let offline = false;

  beforeAll(async () => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-logos-'));
    brandDir = path.join(rootDir, 'brand');
    cacheDir = path.join(rootDir, 'cache');
    fs.mkdirSync(brandDir, { recursive: true });
    fs.writeFileSync(path.join(brandDir, 'LOCALCO.svg'), VALID_SVG);
    fs.writeFileSync(path.join(brandDir, 'manifest.json'), JSON.stringify({
      LOCALCO: { file: 'LOCALCO.svg', name: 'Local Co', kind: 'stock' },
      WRONGKIND: { file: 'LOCALCO.svg', name: 'Wrong Kind Stock', kind: 'stock' },
    }));

    mockApiServer = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      upstreamHits.push(u.pathname + u.search);
      seenHeaders.push(req.headers);

      if (offline) {
        res.destroy();
        return;
      }

      if (u.pathname === '/v1/logos/BSE%3AREMOTECO') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'X-Logo-Fallback': 'none', 'X-Logo-Known': 'true' });
        res.end(VALID_SVG);
        return;
      }
      if (u.pathname === '/v1/logos/ETERNAL') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'X-Logo-Fallback': 'none' });
        res.end(VALID_SVG);
        return;
      }
      if (u.pathname === '/v1/asset-logos/NIFTYNEXT50') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'X-Logo-Set': 'asset' });
        res.end(VALID_SVG);
        return;
      }
      if (u.pathname === '/v1/asset-logos/STOCKNOTASSET') {
        // Pretend asset endpoint returns non-asset set — index mode must ignore
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'X-Logo-Set': 'stock' });
        res.end(VALID_SVG);
        return;
      }
      if (u.pathname === '/v1/logos/MONOGRAMCO') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'X-Logo-Fallback': 'monogram', 'X-Logo-Known': 'false' });
        res.end(VALID_SVG);
        return;
      }
      if (u.pathname === '/v1/logos/XSSCO') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        return;
      }
      if (u.pathname === '/v1/logos/REDIRECTCO') {
        res.writeHead(302, { Location: 'https://evil.example/logo.svg' });
        res.end();
        return;
      }
      if (u.pathname === '/v1/logos/RATELIMITCO') {
        res.writeHead(429, { 'Retry-After': '60' });
        res.end('Too Many Requests');
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":"not found"}');
    });

    await new Promise<void>(resolve => {
      mockApiServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = mockApiServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    mockOrigin = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => mockApiServer.close(() => resolve()));
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('prioritizes local asset, persists disk cache across restarts, and deduplicates concurrent requests', async () => {
    upstreamHits = [];
    seenHeaders = [];

    const service1 = createLogoService({
      brandDir,
      cacheDir,
      apiOrigin: mockOrigin,
      allowInsecureOriginForTest: true,
    });

    const local = await service1.resolve({ symbol: 'LOCALCO', kind: 'stock' });
    expect(local.ok).toBe(true);
    expect(local.source).toBe('local-asset');
    expect(upstreamHits).toHaveLength(0);

    // Concurrent calls for REMOTECO should deduplicate to 1 upstream fetch
    const [r1, r2, r3] = await Promise.all([
      service1.resolve({ symbol: 'REMOTECO', kind: 'stock', exch: 'BSE' }),
      service1.resolve({ symbol: 'REMOTECO', kind: 'stock', exch: 'BSE' }),
      service1.resolve({ symbol: 'REMOTECO', kind: 'stock', exch: 'BSE' }),
    ]);
    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    expect(upstreamHits).toEqual(['/v1/logos/BSE%3AREMOTECO?fallback=none']);
    // No credential headers leaked
    expect(seenHeaders[0].authorization).toBeUndefined();
    expect(seenHeaders[0].cookie).toBeUndefined();

    // New service instance (simulating server restart) reads persisted disk cache without hitting network
    upstreamHits = [];
    const service2 = createLogoService({
      brandDir,
      cacheDir,
      apiOrigin: mockOrigin,
      allowInsecureOriginForTest: true,
    });
    const afterRestart = await service2.resolve({ symbol: 'REMOTECO', kind: 'stock', exch: 'BSE' });
    expect(afterRestart.ok).toBe(true);
    expect(afterRestart.source).toBe('disk-cache');
    expect(upstreamHits).toHaveLength(0);
  });

  it('shares transient retries, serves the persisted result offline, and scopes exchange collisions', async () => {
    const dir = path.join(rootDir, 'cache-retry');
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockImplementation(async () => new Response(VALID_SVG, { headers: { 'Content-Type': 'image/svg+xml' } }));
    const service = createLogoService({ brandDir, cacheDir: dir, fetchImpl });
    const request = { symbol: 'TESTCO', exch: 'BSE' };
    const results = await Promise.all([service.resolve(request), service.resolve({ ...request, refresh: true })]);
    expect(results.every(r => r.ok)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const offlineService = createLogoService({ brandDir, cacheDir: dir, fetchImpl, enableRemote: false });
    expect((await offlineService.resolve({ symbol: 'testco-eq', exch: 'bse' })).source).toBe('disk-cache');
    expect((await offlineService.resolve({ symbol: 'TESTCO', exch: 'NSE', remote: true })).ok).toBe(false);
    expect((await offlineService.resolve({ symbol: 'LOCALCO', exch: 'BSE' })).ok).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('bounds retries for outages without persisting transient failures', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('temporary connection loss'));
    const service = createLogoService({ brandDir, cacheDir: path.join(rootDir, 'cache-net'), fetchImpl });
    const request = { symbol: 'SENSEX', kind: 'index', exch: 'BSE' };
    expect((await service.resolve(request)).status).toBe('unavailable');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    fetchImpl.mockResolvedValueOnce(new Response(VALID_SVG, { headers: { 'Content-Type': 'image/svg+xml' } }));
    expect((await service.resolve(request)).ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('only reuses old unqualified entries for unambiguous catalogue listings', async () => {
    const dir = path.join(rootDir, 'cache-legacy');
    const service = createLogoService({ brandDir, cacheDir: dir, apiOrigin: mockOrigin, allowInsecureOriginForTest: true });
    expect((await service.resolve({ symbol: 'ZOMATO' })).ok).toBe(true);
    const offlineService = createLogoService({
      brandDir, cacheDir: dir, enableRemote: false,
      allowLegacyCache: (symbol: string, kind: string, exch: string) => symbol === 'ZOMATO' && kind === 'stock' && exch === 'NSE',
    });
    expect((await offlineService.resolve({ symbol: 'ZOMATO', exch: 'NSE' })).source).toBe('disk-cache');
    expect((await offlineService.resolve({ symbol: 'ZOMATO', exch: 'BSE' })).ok).toBe(false);
  });

  it('resolves renamed stock aliases & verified index aliases cleanly and refuses monogram/stock index substitutes', async () => {
    upstreamHits = [];
    const svc = createLogoService({
      brandDir,
      cacheDir: path.join(rootDir, 'cache-alias'),
      apiOrigin: mockOrigin,
      allowInsecureOriginForTest: true,
    });

    const zomato = await svc.resolve({ symbol: 'ZOMATO', kind: 'stock' });
    expect(zomato.ok).toBe(true);
    expect(zomato.source).toBe('remote-cached');

    const nxt50 = await svc.resolve({ symbol: 'NIFTYNXT50', kind: 'index' });
    expect(nxt50.ok).toBe(true);
    expect(upstreamHits).toContain('/v1/asset-logos/NIFTYNEXT50?kind=index&fallback=none');

    // Index lookup must reject non-asset sets and never fall back to /v1/logos/
    upstreamHits = [];
    const badIndex = await svc.resolve({ symbol: 'STOCKNOTASSET', kind: 'index' });
    expect(badIndex.ok).toBe(false);
    expect(upstreamHits).toEqual(['/v1/asset-logos/STOCKNOTASSET?kind=index&fallback=none']);

    // Local manifest stock entry cannot satisfy index lookup
    const wrongKind = await svc.resolve({ symbol: 'WRONGKIND', kind: 'index' });
    expect(wrongKind.ok).toBe(false);

    // Reject HTTP 200 generic monogram fallback
    const mono = await svc.resolve({ symbol: 'MONOGRAMCO', kind: 'stock' });
    expect(mono.ok).toBe(false);
    expect(mono.status).toBe('miss');
  });

  it('blocks SVG XSS, HTTP redirects, bad symbols, rate limits, and falls back to stale cache when offline', async () => {
    const cDir = path.join(rootDir, 'cache-sec');
    let clock = 1_000_000;
    const svc = createLogoService({
      brandDir,
      cacheDir: cDir,
      apiOrigin: mockOrigin,
      allowInsecureOriginForTest: true,
      cacheTtlMs: 10_000,
      now: () => clock,
    });

    expect((await svc.resolve({ symbol: '../etc/passwd' })).status).toBe('bad_symbol');
    expect((await svc.resolve({ symbol: 'XSSCO' })).ok).toBe(false);
    expect((await svc.resolve({ symbol: 'REDIRECTCO' })).ok).toBe(false);

    // Populate cache, advance clock past TTL, go offline -> stale cache serves cleanly
    const fresh = await svc.resolve({ symbol: 'ZOMATO' });
    expect(fresh.ok).toBe(true);
    clock += 50_000;
    offline = true;
    try {
      const stale = await svc.resolve({ symbol: 'ZOMATO' });
      expect(stale.ok).toBe(true);
      expect(stale.source).toBe('disk-stale');
    } finally {
      offline = false;
    }

    // Negative cache / 429 cooldown prevents hammering on immediate retry
    upstreamHits = [];
    const rl1 = await svc.resolve({ symbol: 'RATELIMITCO' });
    expect(rl1.status).toBe('rate_limited');
    const hitsAfterFirst = upstreamHits.length;
    const rl2 = await svc.resolve({ symbol: 'RATELIMITCO' });
    expect(rl2.status).toBe('rate_limited');
    expect(rl2.source).toBe('negative-cache');
    expect(upstreamHits).toHaveLength(hitsAfterFirst);

    // Untrusted apiOrigin is rejected
    expect(() => createLogoService({ apiOrigin: 'http://untrusted.example' })).toThrow(/Untrusted logo API origin/);
  });

  it('exposes /api/logos/image and /api/logos/audit on createOrderFlowServer with SVG sandbox CSP', async () => {
    const srvDataDir = path.join(rootDir, 'srv-data');
    const app = createOrderFlowServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: srvDataDir,
      brandDir,
      distDir: path.join(rootDir, 'no-dist'),
      logoApiOrigin: mockOrigin,
      allowInsecureLogoOriginForTest: true,
      universe: [
        { symbol: 'LOCALCO', name: 'Local Co', kind: 'stock', exch: 'NSE', lot: 100 },
        { symbol: 'ZOMATO', name: 'Eternal Ltd', kind: 'stock', exch: 'NSE', lot: 1000 },
        { symbol: 'NIFTYNXT50', name: 'Nifty Next 50', kind: 'index', exch: 'NSE', lot: 25 },
      ],
      log: () => {},
    });
    const port = await app.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      const res = await fetch(`${base}/api/logos/image?symbol=ZOMATO&kind=stock&exch=NSE`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('image/svg+xml');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-security-policy')).toContain('sandbox');

      const bad = await fetch(`${base}/api/logos/image?symbol=../evil`);
      expect(bad.status).toBe(400);

      const miss = await fetch(`${base}/api/logos/image?symbol=UNKNOWNCO99`);
      expect(miss.status).toBe(404);
      const optional = await fetch(`${base}/api/logos/image?symbol=UNKNOWNCO99&fallback=monogram`);
      expect(optional.status).toBe(204);
      expect(await optional.text()).toBe('');

      const auditRes = await fetch(`${base}/api/logos/audit`);
      expect(auditRes.status).toBe(200);
      const audit = await auditRes.json();
      expect(audit).toMatchObject({
        total: 3,
        localAsset: 1,
        diskCached: 1,
        needsResolution: 1,
      });
    } finally {
      await app.close();
    }
  });
});
