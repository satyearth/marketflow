// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createOrderFlowServer } from '../../server/index.mjs';

const DATE = '2026-10-30';
const CLOCK = Date.parse(`${DATE}T11:00:00+05:30`);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-srv-'));

const universe = [
  { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', kind: 'index', exch: 'NSE', lot: 75 },
  { symbol: 'RELIANCE', name: 'Reliance', apiKey: 'NSE:RELIANCE', kind: 'stock', exch: 'NSE', lot: 500, sector: 'oil-gas' },
];

function mockProvider() {
  return {
    id: 'mock',
    label: 'Mock Broker',
    dataKind: 'live',
    alwaysLive: false,
    now: () => CLOCK,
    async init() {},
    async instruments() {
      return [
        { ...universe[0], supported: true, hasOptions: true, hasFutures: true, source: 'provider' },
        { ...universe[1], supported: true, hasOptions: true, hasFutures: true, source: 'provider' },
        { symbol: 'UNSUPIDX', name: 'Unsupported Index', apiKey: 'BSE:UNSUPIDX', kind: 'index', exch: 'BSE', lot: 10, supported: false, hasOptions: false, hasFutures: false, source: 'catalogue' },
      ];
    },
    async expiries() { return ['2026-11-24']; },
    async optionChain(u: { symbol: string }, expiry: string) {
      return {
        expiry,
        at: CLOCK,
        spot: u.symbol === 'NIFTY' ? 24500 : 1400,
        prevClose: u.symbol === 'NIFTY' ? 24400 : 1380,
        atm: null,
        strikes: [{
          strike: u.symbol === 'NIFTY' ? 24500 : 1400,
          call: { ltp: 100, prevClose: 90, oi: 10000, prevOi: 9000, volume: 500, prevVolume: null, avgPrice: 98, iv: 14, bid: 99, ask: 101, bidQty: 75, askQty: 75, dayHigh: 110, dayLow: 85, lastTradeAt: CLOCK, delta: 0.5 },
          put: { ltp: 95, prevClose: 105, oi: 12000, prevOi: 11000, volume: 600, prevVolume: null, avgPrice: 96, iv: 15, bid: 94, ask: 96, bidQty: 75, askQty: 75, dayHigh: 108, dayLow: 90, lastTradeAt: CLOCK, delta: -0.5 },
        }],
      };
    },
    async futures() {
      return [{
        date: '2026-11-24',
        prevClose: 24450,
        prevOi: 50000,
        candles: [{ at: Date.parse(`${DATE}T09:15:00+05:30`), close: 24520, oi: 55000 }],
      }];
    },
  };
}

afterAll(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

describe('server/index.mjs HTTP, collector, auth & security', () => {
  it('serves status, market, minute snapshots, futures, and enforces security headers', async () => {
    const app = createOrderFlowServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDir,
      distDir: path.join(tmpDir, 'no-dist'),
      universe,
      provider: mockProvider(),
      log: () => {},
    });
    const port = await app.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      const statusRes = await fetch(`${base}/api/status`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(statusRes.headers.get('x-frame-options')).toBe('DENY');
      expect(statusRes.headers.get('content-security-policy')).toContain("default-src 'self'");
      const status = await statusRes.json();
      expect(status).toMatchObject({
        ready: true,
        session: DATE,
        universe: 3,
        supportedUniverse: 2,
        dynamicInstruments: true,
        provider: { id: 'mock', label: 'Mock Broker', dataKind: 'live' },
      });

      const instRes = await fetch(`${base}/api/instruments`);
      expect(instRes.status).toBe(200);
      const inst = await instRes.json();
      expect(inst).toMatchObject({ dynamic: true, total: 3, supported: 2 });
      expect(inst.instruments.find((u: { symbol: string }) => u.symbol === 'UNSUPIDX')?.supported).toBe(false);

      const marketRes = await fetch(`${base}/api/market`);
      expect(marketRes.status).toBe(200);
      const market = await marketRes.json();
      expect(market.schema).toBe(1);
      expect(market.series).toHaveLength(2);
      expect(market.minutes).toHaveLength(1);

      const hhmm = market.minutes[0][0];
      const minRes = await fetch(`${base}/api/market/${DATE}/${hhmm}`);
      expect(minRes.status).toBe(200);
      expect((await fetch(`${base}/api/market/${DATE}/9999`)).status).toBe(404);

      const futRes = await fetch(`${base}/api/futures/NIFTY?session=${DATE}`);
      expect(futRes.status).toBe(200);
      const fut = await futRes.json();
      expect(fut.symbol).toBe('NIFTY');
      expect(fut.months[0].candles).toHaveLength(1);

      const batchRes = await fetch(`${base}/api/futures?symbols=NIFTY,RELIANCE,UNKNOWN&session=${DATE}`);
      expect(batchRes.status).toBe(200);
      const batch = await batchRes.json();
      expect(batch.results.NIFTY).toHaveLength(1);
      expect(batch.results.RELIANCE).toHaveLength(1);
      expect(batch.results.UNKNOWN).toBeNull();
      expect(batch.failed).toEqual([]);
      expect((await fetch(`${base}/api/futures?symbols=&session=${DATE}`)).status).toBe(400);

      const chainRes = await fetch(`${base}/api/chain/NIFTY?expiry=2026-11-24`);
      expect(chainRes.status).toBe(200);
      const chainJson = await chainRes.json();
      expect(chainJson.symbol).toBe('NIFTY');
      expect(chainJson.expiry).toBe('2026-11-24');
      expect(chainJson.expiries).toEqual(['2026-11-24']);
      expect(chainJson.series.r.length).toBeGreaterThan(0);
      expect((await fetch(`${base}/api/chain/NIFTY?expiry=bad`)).status).toBe(400);
      expect((await fetch(`${base}/api/chain/UNKNOWN`)).status).toBe(404);
      const unsupChainRes = await fetch(`${base}/api/chain/UNSUPIDX`);
      expect(unsupChainRes.status).toBe(404);
      expect(await unsupChainRes.json()).toMatchObject({ unsupported: true });
      const unsupFutRes = await fetch(`${base}/api/futures/UNSUPIDX?session=${DATE}`);
      expect(unsupFutRes.status).toBe(404);
      expect(await unsupFutRes.json()).toMatchObject({ unsupported: true });

      expect((await fetch(`${base}/api/futures/NIFTY?session=2020-01-01`)).status).toBe(400);
      expect((await fetch(`${base}/api/futures/UNKNOWN?session=${DATE}`)).status).toBe(404);
      expect((await fetch(`${base}/api/status`, { method: 'POST' })).status).toBe(405);
      expect((await fetch(`${base}/api/status%00`)).status).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('enforces constant-time Basic Auth when MF_BASIC_AUTH is configured', async () => {
    const app = createOrderFlowServer({
      port: 0,
      host: '127.0.0.1',
      auth: 'trader:secret123',
      dataDir: tmpDir,
      distDir: path.join(tmpDir, 'no-dist'),
      universe,
      provider: mockProvider(),
      log: () => {},
    });
    const port = await app.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      const unauth = await fetch(`${base}/api/status`);
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get('www-authenticate')).toContain('Basic');

      const bad = await fetch(`${base}/api/status`, { headers: { Authorization: `Basic ${Buffer.from('trader:wrongpass').toString('base64')}` } });
      expect(bad.status).toBe(401);

      const good = await fetch(`${base}/api/status`, { headers: { Authorization: `Basic ${Buffer.from('trader:secret123').toString('base64')}` } });
      expect(good.status).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('disambiguates identical symbols across NSE and BSE when exch query parameter is supplied', async () => {
    const dualUniverse = [
      { symbol: 'DUALSYM', name: 'Dual NSE', apiKey: 'NSE:DUALSYM', kind: 'stock', exch: 'NSE', lot: 100 },
      { symbol: 'DUALSYM', name: 'Dual BSE', apiKey: 'BSE:DUALSYM', kind: 'stock', exch: 'BSE', lot: 50 },
    ];
    const dualProvider = {
      ...mockProvider(),
      async instruments() {
        return dualUniverse.map(u => ({ ...u, supported: true, hasOptions: true, hasFutures: true, source: 'provider' }));
      },
      async expiries(u: { exch: string }) { return [u.exch === 'BSE' ? '2026-11-26' : '2026-11-24']; },
      async optionChain(u: { exch: string }, expiry: string) {
        return {
          expiry,
          at: CLOCK,
          spot: u.exch === 'BSE' ? 999 : 555,
          prevClose: u.exch === 'BSE' ? 990 : 550,
          atm: null,
          strikes: [{ strike: u.exch === 'BSE' ? 1000 : 550, call: { ltp: 20, prevClose: 18, oi: 100, prevOi: 90, volume: 10, prevVolume: null, avgPrice: 20, iv: 15, bid: 19, ask: 21, bidQty: 1, askQty: 1, dayHigh: null, dayLow: null, lastTradeAt: null, delta: null } }],
        };
      },
    };
    const app = createOrderFlowServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDir,
      distDir: path.join(tmpDir, 'no-dist'),
      universe: dualUniverse,
      provider: dualProvider,
      log: () => {},
    });
    const port = await app.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      const market = await (await fetch(base + '/api/market')).json();
      expect(market.ladders).toEqual({ 'BSE:DUALSYM': ['2026-11-26'], 'NSE:DUALSYM': ['2026-11-24'] });
      expect(market.series.map((s: { s: string }) => s.s)).toEqual(['BSE:DUALSYM', 'NSE:DUALSYM']);
      expect((await fetch(base + '/api/chain/DUALSYM')).status).toBe(404);
      expect((await fetch(base + '/api/chain/DUALSYM?exch=INVALID')).status).toBe(404);
      const batch = await (await fetch(base + '/api/futures?symbols=NSE:DUALSYM,BSE:DUALSYM')).json();
      expect(Object.keys(batch.results).sort()).toEqual(['BSE:DUALSYM', 'NSE:DUALSYM']);
      const qualified = await (await fetch(base + '/api/chain/BSE%3ADUALSYM')).json();
      expect(qualified.series.sp).toBe(999);
      const bseChain = await (await fetch(`${base}/api/chain/DUALSYM?exch=BSE`)).json();
      expect(bseChain.expiry).toBe('2026-11-26');
      expect(bseChain.series.sp).toBe(999);

      const nseChain = await (await fetch(`${base}/api/chain/DUALSYM?exch=NSE`)).json();
      expect(nseChain.expiry).toBe('2026-11-24');
      expect(nseChain.series.sp).toBe(555);
    } finally {
      await app.close();
    }
  });
});
