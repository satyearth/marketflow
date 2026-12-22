import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMarketFile } from '@/domain/contractScanModel';
import { feedStatus, useMarketFeed } from '@/pages/market-flow/feed';
import { ApiSetupPage } from '@/pages/setup/ApiSetupPage';
import { encodeSeries, marketFile } from '../../server/marketFile.mjs';
import { createRecordedProvider } from '../../server/providers/recorded.mjs';
import { PROVIDER_SPECS } from '../../server/providers/registry.mjs';
import { createUpstoxProvider } from '../../server/providers/upstox.mjs';

const originalFetch = globalThis.fetch;
const originalToken = process.env.UPSTOX_ACCESS_TOKEN;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  if (originalToken === undefined) delete process.env.UPSTOX_ACCESS_TOKEN;
  else process.env.UPSTOX_ACCESS_TOKEN = originalToken;
  delete process.env.MF_RECORDED_DIR;
  vi.restoreAllMocks();
});

describe('Phase 2: feedStatus and useFeedStatus reliability', () => {
  it('does not permanently cache null after a transient network error or HTTP failure', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(new Response('error', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        configured: true,
        connectionState: 'demo_mode',
        provider: { id: 'demo', label: 'Demo', alwaysLive: true, dataKind: 'simulated' },
        ready: true,
        lastError: null,
      }), { status: 200 }));
    globalThis.fetch = fetchMock as typeof fetch;

    expect(await feedStatus(true)).toBeNull();
    expect(await feedStatus()).toBeNull();
    const recovered = await feedStatus();
    expect(recovered?.provider?.id).toBe('demo');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('re-fetches feedStatus(true) when orderflow:provider-changed fires', async () => {
    let statusCalls = 0;
    let activeProvider: 'demo' | 'upstox' = 'demo';
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/status')) {
        statusCalls += 1;
        return new Response(JSON.stringify({
          configured: true,
          connectionState: activeProvider === 'demo' ? 'demo_mode' : 'connected',
          provider: activeProvider === 'demo'
            ? { id: 'demo', label: 'Demo', alwaysLive: true, dataKind: 'simulated' }
            : { id: 'upstox', label: 'Upstox', alwaysLive: false, dataKind: 'live' },
          ready: true,
          lastError: null,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'loading' }), { status: 503 });
    }) as typeof fetch;

    // Seed module cache with demo first, then reset counter before mounting hook.
    await feedStatus(true);
    statusCalls = 0;

    const { result } = renderHook(() => useMarketFeed());
    await waitFor(() => expect(result.current.status?.provider?.id).toBe('demo'));

    activeProvider = 'upstox';
    await act(async () => {
      window.dispatchEvent(new CustomEvent('orderflow:provider-changed'));
    });
    await waitFor(() => expect(result.current.status?.provider?.id).toBe('upstox'));
    expect(statusCalls).toBe(1);
  });
});

describe('Phase 2: recorded provider expiry strictness', () => {
  it('throws on unrecorded expiry requests and falls back to [chain.expiry] when ladder is absent', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-rec-p2-'));
    try {
      const date = '2026-10-30';
      const open = Date.parse(`${date}T09:15:00+05:30`);
      const day = {
        schema: 1,
        date,
        recordedAt: '',
        source: 'test',
        note: '',
        chains: {
          RELIANCE: {
            chain: {
              expiry: '2026-11-24',
              at: open + 60_000,
              spot: 1350,
              prevClose: 1340,
              atm: 1350,
              strikes: [{ strike: 1350, call: { ltp: 20, oi: 1000 }, put: { ltp: 18, oi: 900 } }],
            },
          },
          NIFTY: {
            ladder: ['2026-11-03', '2026-11-10'],
            chain: {
              expiry: '2026-11-03',
              at: open + 60_000,
              spot: 24500,
              prevClose: 24400,
              atm: 24500,
              strikes: [{ strike: 24500, call: { ltp: 120, oi: 5000 }, put: { ltp: 110, oi: 4500 } }],
            },
          },
        },
        futures: {},
      };
      fs.writeFileSync(path.join(dir, `${date}.json.gz`), gzipSync(JSON.stringify(day)));
      process.env.MF_RECORDED_DIR = dir;

      const recorded = createRecordedProvider([]);
      await recorded.init();

      expect(await recorded.expiries({ symbol: 'RELIANCE' } as never)).toEqual(['2026-11-24']);
      await expect(recorded.optionChain({ symbol: 'RELIANCE' } as never, '2026-12-29'))
        .rejects.toThrow('Expiry 2026-12-29 was not recorded for RELIANCE.');
      await expect(recorded.optionChain({ symbol: 'NIFTY' } as never, '2026-11-10'))
        .rejects.toThrow('Expiry 2026-11-10 was not recorded for NIFTY.');
      const valid = await recorded.optionChain({ symbol: 'RELIANCE' } as never, '2026-11-24');
      expect(valid.expiry).toBe('2026-11-24');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Phase 2: upstox provider reliability (mocked fetch only)', () => {
  const secretToken = 'super-secret-upstox-token-xyz';
  const nifty = { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', kind: 'index', exch: 'NSE', lot: 75 };

  function makeInstrumentResponses() {
    const now = Date.now();
    const pastMs = now - 30 * 86_400_000;
    const nearLiveMs = now + 7 * 86_400_000;
    const farLiveMs = now + 40 * 86_400_000;
    const nseRows = [
      // Past expiry first with stale lot size 50
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'FUT', instrument_key: 'NSE_FO|NIFTY_PAST', lot_size: 50, expiry: pastMs },
      // Far live expiry BEFORE near live expiry with lot size 99
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'FUT', instrument_key: 'NSE_FO|NIFTY_FAR', lot_size: 99, expiry: farLiveMs },
      // Near live expiry with real lot size 75
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'FUT', instrument_key: 'NSE_FO|NIFTY_NEAR', lot_size: 75, expiry: nearLiveMs },
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'CE', instrument_key: 'NSE_FO|NIFTY_CE', lot_size: 75, expiry: nearLiveMs },
      // Another trailing far live row trying to overwrite lot_size with 120
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'PE', instrument_key: 'NSE_FO|NIFTY_PE', lot_size: 120, expiry: farLiveMs },
    ];
    return {
      nseGz: gzipSync(JSON.stringify(nseRows)),
      bseGz: gzipSync(JSON.stringify([])),
      nearLiveDate: new Date(nearLiveMs + 330 * 60_000).toISOString().slice(0, 10),
      sessionDate: new Date(now + 330 * 60_000).toISOString().slice(0, 10),
    };
  }

  it('selects nearest live expiry lot_size, guards non-finite prevClose, and retries 429/503 with bounded backoff', async () => {
    process.env.UPSTOX_ACCESS_TOKEN = secretToken;
    const { nseGz, bseGz, nearLiveDate } = makeInstrumentResponses();
    let chainAttempts = 0;
    let quoteAttempts = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('NSE.json.gz')) return new Response(nseGz, { status: 200 });
      if (url.endsWith('BSE.json.gz')) return new Response(bseGz, { status: 200 });
      if (url.includes('/v2/option/chain')) {
        chainAttempts += 1;
        if (chainAttempts === 1) {
          return new Response('rate limit', { status: 429, headers: { 'Retry-After': '0.1' } });
        }
        return new Response(JSON.stringify({
          status: 'success',
          data: [{ strike_price: 24500, underlying_spot_price: 24510, call_options: { market_data: { ltp: 100, oi: 10 } } }],
        }), { status: 200 });
      }
      if (url.includes('/v2/market-quote/quotes')) {
        quoteAttempts += 1;
        if (quoteAttempts === 1) {
          return new Response('busy', { status: 503, headers: { 'Retry-After': '0.1' } });
        }
        // last_price missing while net_change is finite => prevClose MUST be null, never NaN
        return new Response(JSON.stringify({
          status: 'success',
          data: { 'NSE_INDEX:Nifty 50': { net_change: 50 } },
        }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const provider = createUpstoxProvider([nifty] as never);
    await provider.init();

    const instruments = await provider.instruments();
    expect(instruments.find(i => i.symbol === 'NIFTY')?.lot).toBe(75);

    const chain = await provider.optionChain(nifty as never, nearLiveDate);
    expect(chainAttempts).toBe(2);
    expect(quoteAttempts).toBe(2);
    expect(chain.prevClose).toBeNull();
    expect(Number.isNaN(chain.prevClose)).toBe(false);
  });

  it('classifies expired tokens from statusText or body without leaking raw token', async () => {
    process.env.UPSTOX_ACCESS_TOKEN = secretToken;
    const { nseGz, bseGz, nearLiveDate } = makeInstrumentResponses();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('NSE.json.gz')) return new Response(nseGz, { status: 200 });
      if (url.endsWith('BSE.json.gz')) return new Response(bseGz, { status: 200 });
      return new Response(`bad token ${secretToken}`, { status: 401, statusText: 'Token Expired' });
    }) as typeof fetch;

    const provider = createUpstoxProvider([nifty] as never);
    await provider.init();
    let message = '';
    try {
      await provider.optionChain(nifty as never, nearLiveDate);
    } catch (err) {
      message = String((err as Error)?.message ?? err);
    }
    expect(message).toBe('Upstox 401 token expired');
    expect(message).not.toContain(secretToken);
  });

  it('bounds retries on repeated 429 and propagates 401/403/429 in futures daily-candle fetch while tolerating 404', async () => {
    process.env.UPSTOX_ACCESS_TOKEN = secretToken;
    const { nseGz, bseGz, sessionDate } = makeInstrumentResponses();

    const runWithDailyResponse = async (dailyFactory: () => Response) => {
      let dailyCalls = 0;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('NSE.json.gz')) return new Response(nseGz, { status: 200 });
        if (url.endsWith('BSE.json.gz')) return new Response(bseGz, { status: 200 });
        if (url.includes('/days/1/')) {
          dailyCalls += 1;
          return dailyFactory();
        }
        if (url.includes('/minutes/1')) {
          return new Response(JSON.stringify({
            status: 'success',
            data: { candles: [[`${sessionDate}T09:15:00+05:30`, 24500, 24520, 24490, 24510, 100, 50000]] },
          }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch;
      const provider = createUpstoxProvider([nifty] as never);
      await provider.init();
      const months = await provider.futures(nifty as never, sessionDate);
      return { months, dailyCalls };
    };

    // Genuine 404 tolerated
    const ok404 = await runWithDailyResponse(() => new Response('missing', { status: 404 }));
    expect(ok404.months[0].prevClose).toBeNull();
    expect(ok404.months[0].prevOi).toBeNull();
    expect(ok404.months[0].candles).toHaveLength(1);

    // 401, 403, and 429 MUST propagate
    await expect(runWithDailyResponse(() => new Response('expired', { status: 401 }))).rejects.toThrow('Upstox 401 token expired');
    await expect(runWithDailyResponse(() => new Response('forbidden', { status: 403 }))).rejects.toThrow('Upstox 403 request failed');

    // 429 retry bounding: 1 live future month => exactly 1 initial + 2 retries = 3 calls
    const singleFutMs = Date.now() + 7 * 86_400_000;
    const singleSessionDate = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const singleNseGz = gzipSync(JSON.stringify([
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'FUT', instrument_key: 'NSE_FO|NIFTY_NEAR', lot_size: 75, expiry: singleFutMs },
    ]));
    let calls429 = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('NSE.json.gz')) return new Response(singleNseGz, { status: 200 });
      if (url.endsWith('BSE.json.gz')) return new Response(bseGz, { status: 200 });
      if (url.includes('/days/1/')) {
        calls429 += 1;
        return new Response('too many', { status: 429, headers: { 'Retry-After': '0.1' } });
      }
      if (url.includes('/minutes/1')) {
        return new Response(JSON.stringify({
          status: 'success',
          data: { candles: [[`${singleSessionDate}T09:15:00+05:30`, 24500, 24520, 24490, 24510, 100, 50000]] },
        }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
    const singleProvider = createUpstoxProvider([nifty] as never);
    await singleProvider.init();
    await expect(singleProvider.futures(nifty as never, singleSessionDate)).rejects.toThrow('Upstox 429 rate limited');
    expect(calls429).toBe(3);
  });

  it('retains maxOutputLength guard on gunzipSync', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'server/providers/upstox.mjs'), 'utf8');
    expect(src).toMatch(/gunzipSync\([\s\S]*maxOutputLength:\s*128\s*\*\s*1024\s*\*\s*1024/);
  });
});

describe('Phase 2: registry exchanges and marketFile lot-size provenance', () => {
  it('declares NSE and BSE for recorded and archive providers', () => {
    expect(PROVIDER_SPECS.find(s => s.id === 'recorded')?.exchanges).toEqual(['NSE', 'BSE']);
    expect(PROVIDER_SPECS.find(s => s.id === 'archive')?.exchanges).toEqual(['NSE', 'BSE']);
  });

  it('emits ls="api" for provider-sourced underlyings and ls="catalogue" otherwise', () => {
    const chain = {
      expiry: '2026-11-24',
      at: 1_790_000_000_000,
      spot: 24500,
      prevClose: 24400,
      atm: 24500,
      strikes: [{ strike: 24500, call: { ltp: 100, oi: 500, volume: 20 } }],
    };
    const fromApi = encodeSeries({ symbol: 'NIFTY', exch: 'NSE', kind: 'index', lot: 75, source: 'provider' }, chain, 1_790_000_000_000)!;
    const fromCatalogue = encodeSeries({ symbol: 'NIFTY', exch: 'NSE', kind: 'index', lot: 75, source: 'catalogue' }, chain, 1_790_000_000_000)!;
    expect(fromApi.ls).toBe('api');
    expect(fromCatalogue.ls).toBe('catalogue');

    const parsed = parseMarketFile(marketFile({ at: 1_790_000_000_000, date: '2026-10-30', series: [fromApi, fromCatalogue], minutes: [], ladders: {} }));
    expect(parsed?.series[0].lotSource).toBe('api');
    expect(parsed?.series[1].lotSource).toBe('catalogue');
  });
});

describe('Phase 2: ApiSetupPage reconstructed dataKind and full 17 fieldMap keys', () => {
  it('exposes reconstructed dataKind option and all 17 FIELD_MAP_KEYS cleanly', async () => {
    let savedPayload: Record<string, unknown> | null = null;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/config') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({
          configured: false,
          providerId: 'http',
          hasUpstoxToken: false,
          hasHttpToken: false,
          hasHttpHeaders: false,
          http: {
            baseUrl: 'https://feed.example.com',
            expiriesPath: '/expiries/{symbol}',
            chainPath: '/chain/{symbol}?expiry={expiry}',
            futuresPath: '/futures/{symbol}?session={session}',
            rps: 10,
            label: 'Archive Bridge',
            dataKind: 'reconstructed',
            fieldMap: null,
          },
        }), { status: 200 });
      }
      if (url.includes('/api/config') && init?.method === 'PUT') {
        savedPayload = JSON.parse(String(init.body));
        return new Response(JSON.stringify({
          configured: true,
          providerId: 'http',
          hasUpstoxToken: false,
          hasHttpToken: false,
          hasHttpHeaders: false,
          http: savedPayload!.http,
        }), { status: 200 });
      }
      if (url.includes('/api/status')) {
        return new Response(JSON.stringify({
          configured: false,
          connectionState: 'not_configured',
          provider: null,
          ready: false,
          lastError: null,
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    render(createElement(MemoryRouter, null, createElement(ApiSetupPage)));
    await waitFor(() => expect(screen.getByLabelText('API base URL')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('combobox', { name: 'Data freshness' }));
    expect(screen.getByRole('option', { name: 'Reconstructed archive' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'Reconstructed archive' }));

    const entries: Array<[string, string, string]> = [
      ['Payload wrapper path (e.g. data.result)', 'dataPath', 'data.result'],
      ['Expiries array key', 'expiriesKey', 'exp_list'],
      ['Spot price key', 'spotKey', 'underlyingSpot'],
      ['Previous close key', 'prevCloseKey', 'prev_close'],
      ['Strikes array key', 'strikesKey', 'rows'],
      ['Strike value key', 'strikeKey', 'k'],
      ['Call leg key', 'callKey', 'CE'],
      ['Put leg key', 'putKey', 'PE'],
      ['Last price (LTP) key', 'ltpKey', 'last'],
      ['Open interest (OI) key', 'oiKey', 'openInt'],
      ['Previous OI key', 'prevOiKey', 'prevOpenInt'],
      ['Volume key', 'volumeKey', 'vol'],
      ['Implied volatility (IV) key', 'ivKey', 'impVol'],
      ['Delta key', 'deltaKey', 'd'],
      ['Futures months array key', 'futuresMonthsKey', 'futMonths'],
      ['Futures expiry date key', 'futuresDateKey', 'expDate'],
      ['Futures candles array key', 'candlesKey', 'bars'],
    ];

    for (const [label, , value] of entries) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }

    fireEvent.click(screen.getByRole('button', { name: 'Save & Connect' }));
    await waitFor(() => expect(savedPayload).not.toBeNull());

    const httpCfg = savedPayload!.http as Record<string, unknown>;
    expect(httpCfg.dataKind).toBe('reconstructed');
    expect(httpCfg.fieldMap).toEqual(Object.fromEntries(entries.map(([, key, val]) => [key, val])));
  });
});
