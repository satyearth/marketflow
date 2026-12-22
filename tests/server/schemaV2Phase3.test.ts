import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSession } from '../../server/archive.mjs';
import { createRecordedProvider } from '../../server/providers/recorded.mjs';
import { createUpstoxProvider } from '../../server/providers/upstox.mjs';

const DATE = '2026-11-06';
const OPEN = Date.parse(`${DATE}T09:15:00+05:30`);
const MIN = 60_000;
const originalFetch = globalThis.fetch;
const originalToken = process.env.UPSTOX_ACCESS_TOKEN;

const tempDirs: string[] = [];
function writeTempSession(payload: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-p3-'));
  tempDirs.push(dir);
  fs.writeFileSync(path.join(dir, `${DATE}.json.gz`), gzipSync(JSON.stringify(payload)));
  return dir;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalToken === undefined) delete process.env.UPSTOX_ACCESS_TOKEN;
  else process.env.UPSTOX_ACCESS_TOKEN = originalToken;
  delete process.env.MF_TEST_SCHEMA_DIR;
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 3: Schema v2 exchange-qualified identity & compatibility', () => {
  it('buildSession emits schema: 2, exchange-qualified keys, recordedExpiries, and deduplicated missing keys', () => {
    const nseDual = { symbol: 'DUAL', name: 'Dual NSE', kind: 'stock', exch: 'NSE', lot: 100 };
    const bseDual = { symbol: 'DUAL', name: 'Dual BSE', kind: 'stock', exch: 'BSE', lot: 25 };
    const missingA = { symbol: 'MISS', name: 'Miss 1', kind: 'stock', exch: 'NSE', lot: 10 };
    const missingB = { symbol: 'MISS', name: 'Miss 2', kind: 'stock', exch: 'NSE', lot: 10 };
    const missingC = { symbol: 'MISS', name: 'Miss BSE', kind: 'stock', exch: 'BSE', lot: 10 };

    const rowsByExch = {
      NSE: [
        { type: 'STF', symbol: 'DUAL', expiry: '2026-11-26', strike: 0, side: '', open: 1000, high: 1010, low: 995, close: 1005, prevClose: 998, spot: 1002, oi: 50000, oiChange: 1000, volume: 100, value: 10050000, lot: 100 },
        { type: 'STO', symbol: 'DUAL', expiry: '2026-11-26', strike: 1000, side: 'CE', open: 20, high: 25, low: 18, close: 22, prevClose: 20, spot: 1002, oi: 12000, oiChange: 500, volume: 200, value: 20440000, lot: 100 },
        { type: 'STO', symbol: 'DUAL', expiry: '2026-12-31', strike: 1000, side: 'CE', open: 40, high: 45, low: 38, close: 42, prevClose: 40, spot: 1002, oi: 5000, oiChange: 100, volume: 50, value: 5210000, lot: 100 },
      ],
      BSE: [
        { type: 'STF', symbol: 'DUAL', expiry: '2026-11-26', strike: 0, side: '', open: 2000, high: 2020, low: 1990, close: 2010, prevClose: 1995, spot: 2008, oi: 25000, oiChange: 500, volume: 50, value: 100500, lot: 25 },
        { type: 'STO', symbol: 'DUAL', expiry: '2026-11-26', strike: 2000, side: 'CE', open: 50, high: 55, low: 45, close: 52, prevClose: 48, spot: 2008, oi: 6000, oiChange: 250, volume: 100, value: 205200, lot: 25 },
        { type: 'STO', symbol: 'DUAL', expiry: '2026-12-31', strike: 2000, side: 'CE', open: 80, high: 85, low: 75, close: 82, prevClose: 78, spot: 2008, oi: 2000, oiChange: 50, volume: 25, value: 52050, lot: 25 },
      ],
    };

    const result = buildSession(DATE, rowsByExch, {}, [nseDual, bseDual, missingA, missingB, missingC]);
    expect(result.schema).toBe(2);
    expect(Object.keys(result.chains).sort()).toEqual(['BSE:DUAL', 'NSE:DUAL']);
    expect(Object.keys(result.futures).sort()).toEqual(['BSE:DUAL', 'NSE:DUAL']);
    expect(result.chains['NSE:DUAL'].chain.spot).toBe(1002);
    expect(result.chains['BSE:DUAL'].chain.spot).toBe(2008);
    expect(result.chains['NSE:DUAL'].ladder).toEqual(['2026-11-26', '2026-12-31']);
    expect(result.chains['NSE:DUAL'].recordedExpiries).toEqual(['2026-11-26']);
    expect(result.missing).toEqual(['NSE:MISS', 'BSE:MISS']);
  });

  it('keeps dual-listed NSE:DUAL and BSE:DUAL isolated in Schema v2 without cross-matching', async () => {
    const nseDual = { symbol: 'DUAL', name: 'Dual NSE', kind: 'stock', exch: 'NSE', lot: 100 };
    const bseDual = { symbol: 'DUAL', name: 'Dual BSE', kind: 'stock', exch: 'BSE', lot: 25 };
    const candlesNse = Array.from({ length: 10 }, (_, i) => ({ at: OPEN + i * MIN, close: 1000 + i, oi: 10_000 }));
    const candlesBse = Array.from({ length: 10 }, (_, i) => ({ at: OPEN + i * MIN, close: 2000 + i, oi: 5_000 }));

    const dir = writeTempSession({
      schema: 2,
      date: DATE,
      recordedAt: '',
      source: 'test',
      note: '',
      chains: {
        'NSE:DUAL': {
          ladder: ['2026-11-26', '2026-12-31'],
          recordedExpiries: ['2026-11-26'],
          chain: { expiry: '2026-11-26', at: OPEN + 10 * MIN, spot: 1009, prevClose: 1000, atm: 1000, strikes: [{ strike: 1000, call: { ltp: 22, oi: 1000 } }] },
        },
        'BSE:DUAL': {
          ladder: ['2026-11-26', '2026-12-31'],
          recordedExpiries: ['2026-11-26'],
          chain: { expiry: '2026-11-26', at: OPEN + 10 * MIN, spot: 2009, prevClose: 2000, atm: 2000, strikes: [{ strike: 2000, call: { ltp: 52, oi: 500 } }] },
        },
      },
      futures: {
        'NSE:DUAL': [{ date: '2026-11-26', prevClose: 998, prevOi: 9_000, candles: candlesNse }],
        'BSE:DUAL': [{ date: '2026-11-26', prevClose: 1998, prevOi: 4_500, candles: candlesBse }],
      },
    });

    const provider = createRecordedProvider([nseDual, bseDual] as never, { dir, dirEnv: 'MF_TEST_SCHEMA_DIR' });
    await provider.init();

    const instruments = await provider.instruments();
    const instNse = instruments.find(i => i.exch === 'NSE' && i.symbol === 'DUAL');
    const instBse = instruments.find(i => i.exch === 'BSE' && i.symbol === 'DUAL');
    expect(instNse?.lot).toBe(100);
    expect(instBse?.lot).toBe(25);
    expect(instNse?.expiries).toEqual(['2026-11-26']);
    expect(instBse?.expiries).toEqual(['2026-11-26']);

    const chNse = await provider.optionChain(nseDual as never, '2026-11-26');
    const chBse = await provider.optionChain(bseDual as never, '2026-11-26');
    expect(chNse.strikes[0].strike).toBe(1000);
    expect(chBse.strikes[0].strike).toBe(2000);
    expect(chNse.spot).toBeLessThan(1100);
    expect(chBse.spot).toBeGreaterThan(1900);

    const [fNse] = await provider.futures(nseDual as never, DATE);
    const [fBse] = await provider.futures(bseDual as never, DATE);
    expect(fNse.prevClose).toBe(998);
    expect(fBse.prevClose).toBe(1998);

    // Ambiguous call without exchange must NOT resolve
    expect(await provider.expiries({ symbol: 'DUAL' } as never)).toEqual([]);
    await expect(provider.optionChain({ symbol: 'DUAL' } as never, '2026-11-26')).rejects.toThrow(/was not recorded/);
    // Unrecorded expiry from ladder must be rejected cleanly
    await expect(provider.optionChain(nseDual as never, '2026-12-31')).rejects.toThrow('Expiry 2026-12-31 was not recorded for NSE:DUAL.');
  });

  it('preserves full Schema v1 backward compatibility with bare keys including BSE SENSEX', async () => {
    const sensex = { symbol: 'SENSEX', name: 'Sensex', kind: 'index', exch: 'BSE', lot: 20 };
    const reliance = { symbol: 'RELIANCE', name: 'Reliance', kind: 'stock', exch: 'NSE', lot: 500 };
    const dir = writeTempSession({
      schema: 1,
      date: DATE,
      recordedAt: '',
      source: 'test-v1',
      note: '',
      chains: {
        SENSEX: {
          ladder: ['2026-11-12', '2026-11-19'],
          chain: { expiry: '2026-11-12', at: OPEN + 10 * MIN, spot: 80000, prevClose: 79800, atm: 80000, strikes: [{ strike: 80000, call: { ltp: 400, oi: 2000 } }] },
        },
        RELIANCE: {
          ladder: ['2026-11-26'],
          chain: { expiry: '2026-11-26', at: OPEN + 10 * MIN, spot: 1350, prevClose: 1340, atm: 1350, strikes: [{ strike: 1350, call: { ltp: 20, oi: 5000 } }] },
        },
      },
      futures: {},
    });

    const provider = createRecordedProvider([sensex, reliance] as never, { dir, dirEnv: 'MF_TEST_SCHEMA_DIR' });
    await provider.init();

    expect(await provider.expiries(sensex as never)).toEqual(['2026-11-12', '2026-11-19']);
    expect((await provider.optionChain(sensex as never, '2026-11-12')).spot).toBe(80000);
    // Do NOT cross-match SENSEX onto NSE
    await expect(provider.optionChain({ symbol: 'SENSEX', exch: 'NSE' } as never, '2026-11-12')).rejects.toThrow(/was not recorded/);
    // Bare reliance still replays cleanly
    expect((await provider.optionChain(reliance as never, '2026-11-26')).spot).toBe(1350);
  });

  it('rejects unknown schema versions and malformed sessions missing chains or futures', async () => {
    const unknownDir = writeTempSession({ schema: 99, date: DATE, chains: {}, futures: {} });
    await expect(createRecordedProvider([], { dir: unknownDir, dirEnv: 'MF_TEST_SCHEMA_DIR' }).init())
      .rejects.toThrow(/unknown schema 99/);

    const missingChainsDir = writeTempSession({ schema: 2, date: DATE, futures: {} });
    await expect(createRecordedProvider([], { dir: missingChainsDir, dirEnv: 'MF_TEST_SCHEMA_DIR' }).init())
      .rejects.toThrow(/malformed session/);

    const missingFuturesDir = writeTempSession({ schema: 2, date: DATE, chains: {} });
    await expect(createRecordedProvider([], { dir: missingFuturesDir, dirEnv: 'MF_TEST_SCHEMA_DIR' }).init())
      .rejects.toThrow(/malformed session/);
  });

  it('Upstox selects the most recent expired lot_size when only expired rows exist', async () => {
    process.env.UPSTOX_ACCESS_TOKEN = 'test-token-expired';
    const now = Date.now();
    const olderExpiredMs = now - 90 * 86_400_000;
    const newerExpiredMs = now - 10 * 86_400_000;
    const nseGz = gzipSync(JSON.stringify([
      { segment: 'NSE_FO', underlying_symbol: 'EXPONLY', underlying_key: 'NSE_EQ|INE123', instrument_type: 'FUT', instrument_key: 'NSE_FO|OLD', lot_size: 250, expiry: olderExpiredMs },
      { segment: 'NSE_FO', underlying_symbol: 'EXPONLY', underlying_key: 'NSE_EQ|INE123', instrument_type: 'FUT', instrument_key: 'NSE_FO|NEW', lot_size: 175, expiry: newerExpiredMs },
    ]));
    const bseGz = gzipSync(JSON.stringify([]));

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('NSE.json.gz')) return new Response(nseGz, { status: 200 });
      if (url.endsWith('BSE.json.gz')) return new Response(bseGz, { status: 200 });
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const provider = createUpstoxProvider([] as never);
    await provider.init();
    const instruments = await provider.instruments();
    expect(instruments.find(i => i.symbol === 'EXPONLY')?.lot).toBe(175);
  });
});
