// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createOrderFlowServer } from '../../server/index.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-cfg-api-'));
afterAll(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

describe('/api/config* runtime switching, connection states & security', () => {
  it('starts unconfigured on first launch, enforces CSRF/Host checks, tests & switches providers, and deletes credentials', async () => {
    const app = createOrderFlowServer({
      port: 0,
      host: '127.0.0.1',
      env: {},
      dataDir: tmpDir,
      distDir: path.join(tmpDir, 'no-dist'),
      log: () => {},
    });
    const port = await app.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      // First launch: not configured
      const st0 = await (await fetch(`${base}/api/status`)).json();
      expect(st0.configured).toBe(false);
      expect(st0.connectionState).toBe('not_configured');
      expect((await fetch(`${base}/api/market`)).status).toBe(503);

      // DNS rebinding / foreign Host header rejected (use node:http since fetch strips Host)
      const badHostStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: '/api/config', headers: { Host: 'evil.example.com' } }, res => resolve(res.statusCode ?? 0));
        req.on('error', reject);
        req.end();
      });
      expect(badHostStatus).toBe(403);

      // CSRF protection: missing X-Requested-With rejected
      const noCsrf = await fetch(`${base}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: 'demo' }),
      });
      expect(noCsrf.status).toBe(403);

      // Foreign Origin rejected
      const badOrigin = await fetch(`${base}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow', Origin: 'https://evil.example.com' },
        body: JSON.stringify({ providerId: 'demo' }),
      });
      expect(badOrigin.status).toBe(403);

      // Test Demo Mode connection
      const testDemo = await (await fetch(`${base}/api/config/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow' },
        body: JSON.stringify({ providerId: 'demo' }),
      })).json();
      expect(testDemo.ok).toBe(true);
      expect(testDemo.connectionState).toBe('demo_mode');
      expect(testDemo.sample.symbol).toBe('NIFTY');

      // Test missing Upstox token -> invalid_credentials
      const testBadUpstox = await (await fetch(`${base}/api/config/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow' },
        body: JSON.stringify({ providerId: 'upstox', upstoxToken: '' }),
      })).json();
      expect(testBadUpstox.ok).toBe(false);
      expect(testBadUpstox.connectionState).toBe('invalid_credentials');

      // Save & switch to Demo Mode at runtime
      const saveRes = await fetch(`${base}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow' },
        body: JSON.stringify({ providerId: 'demo' }),
      });
      expect(saveRes.status).toBe(200);
      const saved = await saveRes.json();
      expect(saved.configured).toBe(true);
      expect(saved.providerId).toBe('demo');

      // Provider registry exposes implemented adapters + honest broker evaluation matrix
      const provCatalog = await (await fetch(`${base}/api/providers`)).json();
      expect(provCatalog.providers.some((p: { id: string; connectable: boolean }) => p.id === 'upstox' && p.connectable)).toBe(true);
      expect(provCatalog.providers.some((p: { id: string; connectable: boolean }) => p.id === 'http' && p.connectable)).toBe(true);
      expect(provCatalog.brokerEvaluation.every((b: { connectable: boolean }) => b.connectable === false)).toBe(true);

      // Wait briefly for demo build to populate
      for (let i = 0; i < 20; i++) {
        const s = await (await fetch(`${base}/api/status`)).json();
        if (s.ready && s.market) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const st1 = await (await fetch(`${base}/api/status`)).json();
      expect(st1.configured).toBe(true);
      expect(st1.connectionState).toBe('demo_mode');
      expect(st1.capabilities.openInterest).toBe('simulated');
      expect(st1.capabilities.greeks).toBe('simulated_model');
      expect((await fetch(`${base}/api/market`)).status).toBe(200);

      // Save an API token then disconnect (configured: false) without deleting saved token
      // The token is synthetic. Never contact a broker during this local lifecycle test.
      const localFetch = globalThis.fetch;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
        String(input).startsWith(base + '/') ? localFetch(input, init) : new Response('', { status: 401 }));
      const apiSave = await fetch(`${base}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow' },
        body: JSON.stringify({ providerId: 'upstox', upstoxToken: 'secret-token-xyz' }),
      });
      fetchSpy.mockRestore();
      expect((await apiSave.json()).hasUpstoxToken).toBe(true);

      const discRes = await fetch(`${base}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow' },
        body: JSON.stringify({ configured: false, providerId: 'upstox' }),
      });
      const discJson = await discRes.json();
      expect(discJson.configured).toBe(false);
      expect(discJson.hasUpstoxToken).toBe(true);
      expect((await (await fetch(`${base}/api/status`)).json()).connectionState).toBe('not_configured');

      // Test errors must scrub raw credential values
      const errTest = await (await fetch(`${base}/api/config/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow' },
        body: JSON.stringify({ providerId: 'http', http: { baseUrl: 'http://127.0.0.1:1/secret-leak-token' }, httpToken: 'secret-leak-token' }),
      })).json();
      expect(errTest.ok).toBe(false);
      expect(errTest.message).not.toContain('secret-leak-token');

      // Reject unsafe header injection / prototype-pollution keys on PUT /api/config
      const badHdr = await fetch(`${base}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OrderFlow' },
        body: JSON.stringify({ providerId: 'http', httpHeaders: '{"__proto__":"pollute"}' }),
      });
      expect(badHdr.status).toBe(400);

      // Delete configuration & credentials
      const delRes = await fetch(`${base}/api/config`, {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'OrderFlow' },
      });
      expect(delRes.status).toBe(200);
      const st2 = await (await fetch(`${base}/api/status`)).json();
      expect(st2.configured).toBe(false);
      expect(st2.connectionState).toBe('not_configured');
    } finally {
      vi.restoreAllMocks();
      await app.close();
    }
  });
});
