// @vitest-environment node
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createOrderFlowServer, redactErrorText } from '../../server/index.mjs';
import { validateImageBuffer } from '../../server/logos.mjs';
import {
  assertSafeResolvedHost,
  createHttpProvider,
  isPrivateIpAddress,
  validateHttpBaseUrl,
} from '../../server/providers/http.mjs';
import { openBrowser, validateLocalBrowserUrl } from '../../scripts/launch.mjs';

const NORMALIZED_SVGS = [
  'CIPLA.svg',
  'HCLTECH.svg',
  'HEROMOTOCO.svg',
  'NTPC.svg',
  'SAIL.svg',
  'SIEMENS.svg',
  'SUZLON.svg',
  'TATAELXSI.svg',
  'TMPV.svg',
  'TORNTPHARM.svg',
];

const U = { symbol: 'NIFTY', name: 'Nifty 50', kind: 'index', exch: 'NSE', lot: 75, apiKey: 'NSE:NIFTY' };

describe('Phase 2 security hardening: SSRF & HTTP provider', () => {
  it('preserves loopback bridges while default-denying RFC 1918, CGNAT, and IPv6 ULA literals', () => {
    expect(() => validateHttpBaseUrl('http://127.0.0.1:9000')).not.toThrow();
    expect(() => validateHttpBaseUrl('http://localhost:9000')).not.toThrow();
    expect(() => validateHttpBaseUrl('http://[::1]:9000')).not.toThrow();

    const privateUrls = [
      'https://10.0.0.1:8443',
      'https://172.16.0.1',
      'https://172.31.255.254',
      'https://192.168.1.10',
      'https://100.64.0.1',
      'https://100.127.255.254',
      'https://[fc00::1]',
      'https://[fd12:3456:789a::1]',
      'http://192.168.1.10:8080',
    ];
    for (const url of privateUrls) {
      expect(() => validateHttpBaseUrl(url), url).toThrow(/private or internal/i);
    }

    // Opt-in LAN bridge allowance via allowPrivate
    expect(() => validateHttpBaseUrl('http://192.168.1.10:8080', { allowPrivate: true })).not.toThrow();
    expect(() => validateHttpBaseUrl('https://10.0.0.5', { allowPrivate: true })).not.toThrow();
    expect(() => validateHttpBaseUrl('https://[fd00::1]:8443', { allowPrivate: true })).not.toThrow();

    // Non-private boundary addresses are not misclassified
    expect(isPrivateIpAddress('172.15.255.255')).toBe(false);
    expect(isPrivateIpAddress('172.32.0.1')).toBe(false);
    expect(isPrivateIpAddress('100.63.255.255')).toBe(false);
    expect(isPrivateIpAddress('100.128.0.1')).toBe(false);

    // Metadata, link-local, unspecified, and IPv4-mapped IPv6 remain ALWAYS blocked
    const alwaysBlocked = [
      'https://169.254.169.254/latest',
      'http://0.0.0.0:8080',
      'https://0.1.2.3',
      'https://metadata.google.internal',
      'https://[fe80::1]',
      'https://[::ffff:10.0.0.1]',
      'https://[::ffff:127.0.0.1]',
    ];
    for (const url of alwaysBlocked) {
      expect(() => validateHttpBaseUrl(url, { allowPrivate: true }), url).toThrow(/link-local|metadata|not allowed/i);
    }
  });

  it('enforces post-DNS SSRF checks for non-loopback hostnames', async () => {
    await expect(
      assertSafeResolvedHost('https://rebind.example.test', { lookup: async () => [{ address: '127.0.0.1' }] }),
    ).rejects.toThrow(/DNS rebinding|loopback/i);

    await expect(
      assertSafeResolvedHost('https://meta.example.test', {
        allowPrivate: true,
        lookup: async () => [{ address: '169.254.169.254' }],
      }),
    ).rejects.toThrow(/link-local|metadata/i);

    await expect(
      assertSafeResolvedHost('https://internal.example.test', { lookup: async () => [{ address: '10.2.3.4' }] }),
    ).rejects.toThrow(/private network/i);

    await expect(
      assertSafeResolvedHost('https://internal.example.test', {
        allowPrivate: true,
        lookup: async () => [{ address: '10.2.3.4' }],
      }),
    ).resolves.toBeUndefined();

    await expect(
      assertSafeResolvedHost('https://public.example.test', { lookup: async () => [{ address: '93.184.216.34' }] }),
    ).resolves.toBeUndefined();

    let called = false;
    await assertSafeResolvedHost('http://127.0.0.1:9000', { lookup: async () => { called = true; return []; } });
    expect(called).toBe(false);
  });

  it('classifies HTTP/2-style 401 token expiry from JSON body without leaking body secrets', async () => {
    const expiredFetcher = async () =>
      new Response(JSON.stringify({ message: 'JWT token has expired for secret-raw-token-xyz' }), {
        status: 401,
        statusText: '',
        headers: { 'content-type': 'application/json' },
      });
    const p1 = createHttpProvider([U], { MF_HTTP_BASE_URL: 'https://api.example.com', MF_HTTP_TOKEN: 'secret-raw-token-xyz' }, expiredFetcher);
    await p1.init();
    await expect(p1.expiries(U)).rejects.toThrow(/^401 token expired$/);

    const other401Fetcher = async () =>
      new Response(JSON.stringify({ error: 'invalid_client', message: 'bad key secret-raw-token-xyz' }), {
        status: 401,
        statusText: '',
        headers: { 'content-type': 'application/json' },
      });
    const p2 = createHttpProvider([U], { MF_HTTP_BASE_URL: 'https://api.example.com', MF_HTTP_TOKEN: 'secret-raw-token-xyz' }, other401Fetcher);
    await p2.init();
    await expect(p2.expiries(U)).rejects.toThrow(/^401 from HTTP provider$/);
  });
});

describe('Phase 2 security hardening: Host validation & secret redaction', () => {
  it('rejects missing, empty, or malformed Host headers on HTTP/1.1 with 403', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-host-'));
    const app = createOrderFlowServer({
      port: 0,
      host: '127.0.0.1',
      env: {},
      dataDir: tmpDir,
      distDir: path.join(tmpDir, 'no-dist'),
      log: () => {},
    });
    const port = await app.start();

    const rawHttp11 = (rawHeaders: string[]) => new Promise<string>((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
        sock.write([`GET /api/status HTTP/1.1`, ...rawHeaders, 'Connection: close', '', ''].join('\r\n'));
      });
      let data = '';
      sock.on('data', chunk => { data += chunk.toString('utf8'); });
      sock.on('end', () => resolve(data));
      sock.on('error', reject);
    });

    try {
      const missingHost = await rawHttp11([]);
      expect(missingHost).toMatch(/^HTTP\/1\.1 (?:400|403)\b/);

      const emptyHost = await rawHttp11(['Host:   ']);
      expect(emptyHost).toMatch(/^HTTP\/1\.1 (?:400|403)\b/);

      const multiHost = await rawHttp11(['Host: 127.0.0.1, evil.example']);
      expect(multiHost).toMatch(/^HTTP\/1\.1 403\b/);

      const validHost = await rawHttp11([`Host: 127.0.0.1:${port}`]);
      expect(validHost).toMatch(/^HTTP\/1\.1 200\b/);
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('redacts Basic tokens, Authorization headers, x-api-key headers, and URL-encoded secrets', () => {
    const secret = 'tok+en/with=special chars';
    const encoded = encodeURIComponent(secret);
    const plusEncoded = new URLSearchParams({ v: secret }).toString().slice(2);
    const raw = [
      'Authorization: Basic dXNlcjpwYXNzMTIzNA==',
      'Basic dG9rZW4tYWJj',
      'Bearer my-bearer-secret-999',
      'authorization: RawSchemeSecret',
      'x-api-key: super-api-key-value',
      '{"x-api-key":"json-api-key-val","authorization":"json-auth-val"}',
      `raw=${secret}`,
      `enc=${encoded}`,
      `plus=${plusEncoded}`,
    ].join('\n');

    const redacted = redactErrorText(new Error(raw), { apiSecret: secret });
    expect(redacted).not.toContain('dXNlcjpwYXNzMTIzNA==');
    expect(redacted).not.toContain('dG9rZW4tYWJj');
    expect(redacted).not.toContain('my-bearer-secret-999');
    expect(redacted).not.toContain('RawSchemeSecret');
    expect(redacted).not.toContain('super-api-key-value');
    expect(redacted).not.toContain('json-api-key-val');
    expect(redacted).not.toContain('json-auth-val');
    expect(redacted).not.toContain(secret);
    expect(redacted).not.toContain(encoded);
    expect(redacted).not.toContain(plusEncoded);
    expect(redacted).toContain('[redacted]');
    expect(redactErrorText('Basic feed')).toBe('Basic feed');
    expect(redactErrorText('Basic authentication required')).toBe('Basic authentication required');
    expect(redactErrorText('Basic Archive')).toBe('Basic Archive');
  });
});

describe('Phase 2 security hardening: launcher openBrowser URL validation', () => {
  it('allows only loopback http:// URLs with explicit integer port and rejects unsafe inputs', () => {
    expect(validateLocalBrowserUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787/');
    expect(validateLocalBrowserUrl('http://localhost:8788/setup')).toBe('http://localhost:8788/setup');
    expect(validateLocalBrowserUrl('http://[::1]:8787/')).toBe('http://[::1]:8787/');

    const badUrls = [
      '',
      'https://127.0.0.1:8787/',
      'http://example.com:8787/',
      'http://127.0.0.1:8787/?x=%PATH%',
      'http://127.0.0.1/',
      'http://127.0.0.1:0/',
      'http://127.0.0.1:70000/',
      'http://user:pass@127.0.0.1:8787/',
      'http://127.0.0.1:8787/&calc.exe',
      'http://127.0.0.1:8787/|whoami',
      'http://127.0.0.1:8787/;ls',
      'http://127.0.0.1:8787/$(id)',
      'javascript:alert(1)',
      'file:///C:/Windows/System32/cmd.exe',
    ];
    for (const bad of badUrls) {
      expect(() => validateLocalBrowserUrl(bad), bad).toThrow();
      expect(() => openBrowser(bad), bad).toThrow();
    }
  });
});

describe('Phase 2 security hardening: normalized bundled SVGs', () => {
  it('passes validateImageBuffer() for all 10 normalized SVGs without DOCTYPE/ENTITY declarations', () => {
    const dir = path.resolve('public/brand/underlyings');
    for (const file of NORMALIZED_SVGS) {
      const buf = fs.readFileSync(path.join(dir, file));
      const text = buf.toString('utf8');
      expect(text, file).not.toMatch(/<!DOCTYPE/i);
      expect(text, file).not.toMatch(/<!ENTITY/i);
      expect(text, file).not.toMatch(/&ns_svg;|&ns_xlink;/i);
      expect(validateImageBuffer(buf, 'image/svg+xml'), file).toBe('image/svg+xml');
    }

    const tata = fs.readFileSync(path.join(dir, 'TATAELXSI.svg'), 'utf8');
    expect(tata).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(tata).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
  });
});
