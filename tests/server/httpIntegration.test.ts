// @vitest-environment node
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createOrderFlowServer } from '../../server/index.mjs';
import { createHttpProvider } from '../../server/providers/http.mjs';

const instrument = { symbol: 'TEST', exch: 'NSE', kind: 'stock', lot: 5, apiKey: 'NSE:TEST' };

it('isolates HTTP credentials, market caches, and disconnects across two synthetic feeds', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'mf-synthetic-'));
  const seen: unknown[] = [];
  let reject = false;
  const bridge = createServer((req, res) => {
    seen.push([req.url, req.headers.authorization, req.headers['x-mock']]);
    if (reject) { res.writeHead(401, 'Token expired').end(); return; }
    res.end(JSON.stringify(req.url?.includes('/expiries/') ? ['2099-01-01'] :
      { spot: 105, strikes: [{ strike: 105.125, call: { ltp: 3, oi: 10, volume: 5 } }] }));
  });
  await new Promise<void>(resolve => bridge.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + (bridge.address() as { port: number }).port;
  const app = createOrderFlowServer({ port: 0, universe: [instrument], env: {}, dataDir, log: () => {} });
  const base = 'http://127.0.0.1:' + await app.start();
  const config = (path: string, test = false, extra = {}) => fetch(base + '/api/config' + (test ? '/test' : ''), {
    method: test ? 'POST' : 'PUT', headers: { 'X-Requested-With': 'OrderFlow' },
    body: JSON.stringify({ providerId: 'http', http: { baseUrl: url + path, dataKind: 'simulated' }, ...extra }),
  });
  try {
    const saved = await config('/a', false, { httpToken: 'mock-only', httpHeaders: '{"X-Mock":"fixture-only"}' });
    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toMatch(/mock-only|fixture-only/);
    await vi.waitFor(() => expect(app.state.latest).toBeTruthy());
    expect(seen[0]).toEqual(['/a/expiries/TEST', 'Bearer mock-only', 'fixture-only']);
    expect((await (await fetch(base + '/api/market')).json()).series[0].r[0][0]).toBe(105.125);
    expect((await config('/a', true).then(r => r.json())).ok).toBe(true);
    expect((await config('/b', true).then(r => r.json())).ok).toBe(true);
    expect(seen.at(-1)).toEqual(['/b/chain/TEST?expiry=2099-01-01', undefined, undefined]);
    expect((await config('/a?token=mock')).status).toBe(400);
    expect((await config('/a', false, { providerId: 'constructor' })).status).toBe(400);
    expect((await config('/a', false, { label: 'x'.repeat(17000) })).status).toBe(413);
    reject = true;
    expect((await config('/b', true).then(r => r.json())).connectionState).toBe('token_expired');
    expect((await config('/b').then(r => r.json())).hasHttpToken).toBe(false);
    await vi.waitFor(() => expect(app.state.errorCode).toBe('token_expired'));
    expect((await fetch(base + '/api/market')).status).toBe(503);
    expect(seen.at(-1)).toEqual(['/b/expiries/TEST', undefined, undefined]);
    reject = false;
    await app.build();
    expect(app.state.errorCode).toBeNull();
    expect((await fetch(base + '/api/market')).status).toBe(200);
    expect((await config('/b', false, { configured: false })).status).toBe(200);
    for (const p of ['market', 'market/2026-12-18/1030', 'futures/TEST', 'futures?symbols=TEST', 'chain/TEST']) {
      expect((await fetch(base + '/api/' + p)).status).toBe(503);
    }
  } finally {
    await app.close();
    bridge.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

it.each([400, 401, 403, 404, 429, 500, 503, 'timeout', 'refused', 'empty', 'malformed'])(
  'handles synthetic provider failure %s with bounded retries and recovery', async failure => {
    let failing = true;
    const mock = vi.fn(async () => {
      if (!failing) return Response.json(['2099-01-01']);
      if (failure === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
      if (failure === 'refused') throw new Error('ECONNREFUSED');
      if (typeof failure === 'string') return new Response(failure === 'empty' ? '' : '{');
      return new Response('', { status: failure, headers: { 'Retry-After': '0' } });
    });
    const provider = createHttpProvider([instrument], { MF_HTTP_BASE_URL: 'https://fixture.invalid' }, mock);
    await provider.init();
    await expect(provider.expiries(instrument)).rejects.toThrow();
    expect(mock).toHaveBeenCalledTimes([429, 500, 503, 'timeout', 'refused'].includes(failure) ? 3 : 1);
    failing = false;
    expect(await provider.expiries(instrument)).toEqual(['2099-01-01']);
  },
);
