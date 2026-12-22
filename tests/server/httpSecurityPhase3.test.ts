// @vitest-environment node
import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  createHttpProvider,
  createPinnedLookup,
  pinnedHttpRequest,
  resolveAndValidateHost,
} from '../../server/providers/http.mjs';

const U = { symbol: 'NIFTY', name: 'Nifty 50', kind: 'index', exch: 'NSE', lot: 75, apiKey: 'NSE:NIFTY' };

describe('Phase 3 security hardening: DNS-rebinding TOCTOU & pinned transport', () => {
  it('resolves DNS once per attempt and pins the exact validated IP without re-querying DNS', async () => {
    const dnsAnswers = [
      [{ address: '93.184.216.34', family: 4 }],
      [{ address: '169.254.169.254', family: 4 }],
    ];
    let dnsCalls = 0;
    const lookup = vi.fn(async () => dnsAnswers[dnsCalls++] ?? [{ address: '169.254.169.254', family: 4 }]);
    const observedPinned: Array<{ address: string; family: number } | null> = [];

    const pinnedRequest = vi.fn(async (_url: URL, _init: Record<string, unknown>, pinned: { address: string; family: number } | null) => {
      observedPinned.push(pinned);
      // Verify the pinned lookup helper never calls the underlying DNS resolver
      // and returns the exact validated IP in both callback signatures.
      if (pinned) {
        const pinnedLookup = createPinnedLookup(pinned);
        const single = await new Promise<{ address: string; family: number }>((resolve, reject) => {
          pinnedLookup('rebind.example.test', {}, (err: Error | null, address: string, family: number) => {
            if (err) reject(err);
            else resolve({ address, family });
          });
        });
        expect(single).toEqual({ address: '93.184.216.34', family: 4 });

        const all = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
          pinnedLookup('rebind.example.test', { all: true }, (err: Error | null, list: Array<{ address: string; family: number }>) => {
            if (err) reject(err);
            else resolve(list);
          });
        });
        expect(all).toEqual([{ address: '93.184.216.34', family: 4 }]);
      }
      return new Response(JSON.stringify(['2026-12-31']), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const provider = createHttpProvider(
      [U],
      { MF_HTTP_BASE_URL: 'https://rebind.example.test', MF_HTTP_TOKEN: 'secret-token' },
      globalThis.fetch,
      { lookup, pinnedRequest },
    );
    await provider.init();

    // Attempt 1: DNS returns public IP -> validated once, pinned once, succeeds.
    expect(await provider.expiries(U)).toEqual(['2026-12-31']);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(observedPinned).toEqual([{ address: '93.184.216.34', family: 4 }]);

    // Next request: DNS has rebound to metadata IP -> blocked before pinnedRequest is ever called.
    await expect(provider.expiries(U)).rejects.toThrow(/link-local|metadata/i);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(pinnedRequest).toHaveBeenCalledTimes(1);

    // Loopback rebinding answer is also blocked.
    await expect(
      resolveAndValidateHost('https://rebind.example.test', {
        lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).rejects.toThrow(/DNS rebinding|loopback/i);
  });

  it('revalidates DNS before every retry and blocks attempt 2 when DNS rebinds after 503', async () => {
    let attempt = 0;
    const lookup = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) return [{ address: '93.184.216.34', family: 4 }];
      return [{ address: '127.0.0.1', family: 4 }];
    });
    const pinnedRequest = vi.fn(async () => {
      return new Response('', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'retry-after': '0' },
      });
    });

    const provider = createHttpProvider(
      [U],
      { MF_HTTP_BASE_URL: 'https://retry-rebind.example.test' },
      globalThis.fetch,
      { lookup, pinnedRequest },
    );
    await provider.init();

    await expect(provider.expiries(U)).rejects.toThrow(/DNS rebinding|loopback/i);
    expect(lookup).toHaveBeenCalledTimes(2);
    // Attempt 1 connected to the safe IP and got 503; attempt 2 was blocked before connecting.
    expect(pinnedRequest).toHaveBeenCalledTimes(1);
  });

  it('blocks 302 redirect to http://169.254.169.254/... without following it', async () => {
    let metadataHit = false;
    const redirectServer = createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      res.end('redirecting');
    });
    await new Promise<void>(resolve => redirectServer.listen(0, '127.0.0.1', resolve));
    const port = (redirectServer.address() as { port: number }).port;

    try {
      const provider = createHttpProvider(
        [U],
        { MF_HTTP_BASE_URL: `http://127.0.0.1:${port}`, MF_HTTP_TOKEN: 'secret-tok' },
      );
      await provider.init();
      await expect(provider.expiries(U)).rejects.toThrow(/3xx redirect blocked/i);
      expect(metadataHit).toBe(false);

      // Direct pinnedHttpRequest check: returns 302 unfollowed with headers preserved.
      const res = await pinnedHttpRequest(`http://127.0.0.1:${port}/expiries/NIFTY`, {
        headers: { Accept: 'application/json' },
      });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('http://169.254.169.254/latest/meta-data/');
    } finally {
      redirectServer.close();
    }
  });

  it('preserves end-to-end loopback bridge requests on 127.0.0.1 through the pinned transport', async () => {
    let seenAuth: string | undefined;
    let seenCustomHeader: string | undefined;
    const bridge = createServer((req, res) => {
      seenAuth = req.headers.authorization;
      seenCustomHeader = req.headers['x-bridge'] as string | undefined;
      if (req.url === '/expiries/NIFTY') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(['2026-11-26', '2026-12-31']));
        return;
      }
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: 'x'.repeat(2048) }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>(resolve => bridge.listen(0, '127.0.0.1', resolve));
    const port = (bridge.address() as { port: number }).port;

    try {
      const provider = createHttpProvider(
        [U],
        {
          MF_HTTP_BASE_URL: `http://127.0.0.1:${port}`,
          MF_HTTP_TOKEN: 'loopback-token',
          MF_HTTP_HEADERS: '{"X-Bridge":"ok"}',
        },
      );
      await provider.init();
      expect(await provider.expiries(U)).toEqual(['2026-11-26', '2026-12-31']);
      expect(seenAuth).toBe('Bearer loopback-token');
      expect(seenCustomHeader).toBe('ok');

      // Enforce maxBytes limit on oversized responses
      await expect(
        pinnedHttpRequest(`http://127.0.0.1:${port}/big`, {}, null, { maxBytes: 256 }),
      ).rejects.toThrow(/exceeds maximum allowed size/i);
    } finally {
      bridge.close();
    }
  });
});
