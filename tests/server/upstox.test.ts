import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUpstoxProvider } from '../../server/providers/upstox.mjs';

const universe = [
  { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', kind: 'index', exch: 'NSE', lot: 75 },
];

const originalFetch = globalThis.fetch;
const originalToken = process.env.UPSTOX_ACCESS_TOKEN;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalToken === undefined) delete process.env.UPSTOX_ACCESS_TOKEN;
  else process.env.UPSTOX_ACCESS_TOKEN = originalToken;
});

describe('server/providers/upstox.mjs (mocked v2/v3 contract)', () => {
  it('fails fast on init() when UPSTOX_ACCESS_TOKEN is missing', async () => {
    delete process.env.UPSTOX_ACCESS_TOKEN;
    const provider = createUpstoxProvider(universe as never);
    await expect(provider.init()).rejects.toThrow(/UPSTOX_ACCESS_TOKEN/);
  });

  it('parses gzipped NSE/BSE instrument files, dynamically discovers new F&O symbols, and maps optionChain & futures', async () => {
    process.env.UPSTOX_ACCESS_TOKEN = 'test-token';
    const expiryMs = Date.parse('2026-11-24T15:30:00+05:30');
    const nseInstruments = [
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'FUT', instrument_key: 'NSE_FO|NIFTY_FUT', lot_size: 75, expiry: expiryMs },
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'CE', instrument_key: 'NSE_FO|NIFTY_CE', lot_size: 75, expiry: expiryMs },
      { segment: 'NSE_FO', underlying_symbol: 'NIFTY', underlying_key: 'NSE_INDEX|Nifty 50', instrument_type: 'PE', instrument_key: 'NSE_FO|NIFTY_PE', lot_size: 75, expiry: expiryMs },
      { segment: 'NSE_FO', underlying_symbol: 'NEWFOSTOCK', underlying_key: 'NSE_EQ|INE999A01015', instrument_type: 'CE', instrument_key: 'NSE_FO|NEW_CE', lot_size: 400, name: 'New F&O Co', expiry: expiryMs },
    ];
    const bseInstruments = [
      { segment: 'BSE_FO', underlying_symbol: 'SENSEX', underlying_key: 'BSE_INDEX|SENSEX', underlying_type: 'INDEX', instrument_type: 'CE', instrument_key: 'BSE_FO|SENSEX_CE', lot_size: 20, expiry: expiryMs },
    ];
    const nseGz = gzipSync(JSON.stringify(nseInstruments));
    const bseGz = gzipSync(JSON.stringify(bseInstruments));

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('NSE.json.gz')) return new Response(nseGz, { status: 200 });
      if (url.endsWith('BSE.json.gz')) return new Response(bseGz, { status: 200 });
      if (url.includes('/v2/option/chain')) {
        return new Response(JSON.stringify({
          status: 'success',
          data: [{
            strike_price: 24500,
            underlying_spot_price: 24520,
            call_options: { market_data: { ltp: 120, close_price: 100, oi: 50000, prev_oi: 45000, volume: 1000, bid_price: 119, ask_price: 121, bid_qty: 75, ask_qty: 75 }, option_greeks: { iv: 13.5, delta: 0.52 } },
            put_options: { market_data: { ltp: 95, close_price: 110, oi: 60000, prev_oi: 55000, volume: 1200, bid_price: 94, ask_price: 96, bid_qty: 75, ask_qty: 75 }, option_greeks: { iv: 14.1, delta: -0.48 } },
          }],
        }), { status: 200 });
      }
      if (url.includes('/v2/market-quote/quotes')) {
        return new Response(JSON.stringify({
          status: 'success',
          data: { 'NSE_INDEX:Nifty 50': { last_price: 24520, net_change: 120 } },
        }), { status: 200 });
      }
      if (url.includes('/days/1/')) {
        return new Response(JSON.stringify({
          status: 'success',
          data: { candles: [['2026-10-29T00:00:00+05:30', 24300, 24450, 24250, 24400, 10000, 80000]] },
        }), { status: 200 });
      }
      if (url.includes('/minutes/1')) {
        // Candles arrive newest first from Upstox
        return new Response(JSON.stringify({
          status: 'success',
          data: {
            candles: [
              ['2026-10-30T09:16:00+05:30', 24510, 24530, 24505, 24525, 500, 82000],
              ['2026-10-30T09:15:00+05:30', 24490, 24515, 24485, 24510, 400, 81000],
            ],
          },
        }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const provider = createUpstoxProvider(universe as never);
    await provider.init();
    expect(await provider.expiries(universe[0] as never)).toEqual(['2026-11-24']);

    const chain = await provider.optionChain(universe[0] as never, '2026-11-24');
    expect(chain.spot).toBe(24520);
    expect(chain.prevClose).toBe(24400);
    expect(chain.strikes[0].call?.iv).toBe(13.5);
    expect(chain.strikes[0].put?.delta).toBe(-0.48);

    const months = await provider.futures(universe[0] as never, '2026-10-30');
    expect(months).toHaveLength(1);
    expect(months[0].prevClose).toBe(24400);
    expect(months[0].prevOi).toBe(80000);
    // Sorted ascending
    expect(months[0].candles.map(c => c.close)).toEqual([24510, 24525]);

    const discovered = await provider.instruments();
    expect(discovered.find(d => d.symbol === 'NEWFOSTOCK')).toMatchObject({ kind: 'stock', exch: 'NSE', lot: 400, hasOptions: true, hasFutures: false, supported: true });
    expect(discovered.find(d => d.symbol === 'SENSEX')).toMatchObject({ kind: 'index', exch: 'BSE', lot: 20, hasOptions: true, supported: true });
  });
});
