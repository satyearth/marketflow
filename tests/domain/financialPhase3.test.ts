import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { filterLiveExpiries, isExpirySettled, marketSessionBounds } from '@/domain/marketSession';
import { PremiumChart } from '@/pages/option-chain/OptionChainCharts';
import { timeToExpiryYears, type OptionChainSnapshot } from '@/pages/option-chain/optionChainModel';
// @ts-expect-error -- untyped JS server module
import { blackScholes, createDemoProvider } from '../../server/providers/demo.mjs';

function makeChain(kind: 'index' | 'stock', maxLtp: number): OptionChainSnapshot {
  const strike = kind === 'index' ? 24500 : 1400;
  return {
    symbol: kind === 'index' ? 'NIFTY' : 'RELIANCE',
    kind,
    expiry: '2026-12-29',
    at: Date.parse('2026-12-20T11:00:00+05:30'),
    spot: strike,
    spotPrevClose: strike,
    lot: kind === 'index' ? 65 : 500,
    atmStrike: strike,
    rows: [
      {
        strike: strike - 50,
        isAtm: false,
        call: { ltp: maxLtp, prevClose: maxLtp, change: 0, changePct: 0, oi: 1000, prevOi: 900, oiChange: 100, oiChangePct: 11.1, volume: 500, iv: 14, ivSource: 'model', bid: maxLtp - 1, ask: maxLtp + 1, bidQty: 100, askQty: 100, avgPrice: maxLtp, delta: 0.6, gamma: null, theta: null, vega: null, rho: null, greeksSource: 'unavailable', moneyness: 'ITM' },
        put: { ltp: 10, prevClose: 10, change: 0, changePct: 0, oi: 1000, prevOi: 900, oiChange: 100, oiChangePct: 11.1, volume: 500, iv: 15, ivSource: 'model', bid: 9, ask: 11, bidQty: 100, askQty: 100, avgPrice: 10, delta: -0.4, gamma: null, theta: null, vega: null, rho: null, greeksSource: 'unavailable', moneyness: 'OTM' },
      },
      {
        strike: strike + 50,
        isAtm: false,
        call: { ltp: 20, prevClose: 20, change: 0, changePct: 0, oi: 1000, prevOi: 900, oiChange: 100, oiChangePct: 11.1, volume: 500, iv: 14, ivSource: 'model', bid: 19, ask: 21, bidQty: 100, askQty: 100, avgPrice: 20, delta: 0.4, gamma: null, theta: null, vega: null, rho: null, greeksSource: 'unavailable', moneyness: 'OTM' },
        put: { ltp: maxLtp * 0.8, prevClose: maxLtp * 0.8, change: 0, changePct: 0, oi: 1000, prevOi: 900, oiChange: 100, oiChangePct: 11.1, volume: 500, iv: 15, ivSource: 'model', bid: maxLtp * 0.8 - 1, ask: maxLtp * 0.8 + 1, bidQty: 100, askQty: 100, avgPrice: maxLtp * 0.8, delta: -0.6, gamma: null, theta: null, vega: null, rho: null, greeksSource: 'unavailable', moneyness: 'ITM' },
      },
    ],
    summary: {
      totalCallOi: 2000,
      totalPutOi: 2000,
      totalCallOiChange: 200,
      totalPutOiChange: 200,
      totalCallVolume: 1000,
      totalPutVolume: 1000,
      oiPcr: 1,
      volPcr: 1,
      highestCallOi: [],
      highestPutOi: [],
      highestCallOiAdd: null,
      highestPutOiAdd: null,
      highestOiReduction: null,
      maxPain: null,
      resistance: null,
      support: null,
      atmStrike: strike,
      atmStraddlePremium: null,
      impliedMovePct: null,
      meanCallIv: 14,
      meanPutIv: 15,
      ivSkew: 1,
      partial: false,
    },
  };
}

describe('Phase 3 financial consistency', () => {
  it('formats PremiumChart Y-axis as pts (no ₹) for index options and ₹ for stock options', () => {
    const indexHtml = renderToStaticMarkup(createElement(PremiumChart, { chain: makeChain('index', 250) }));
    expect(indexHtml).toContain('250 pts');
    expect(indexHtml).not.toContain('₹');

    const stockHtml = renderToStaticMarkup(createElement(PremiumChart, { chain: makeChain('stock', 120) }));
    expect(stockHtml).toContain('₹120');
    expect(stockHtml).not.toContain('pts');
  });

  it('aligns isExpirySettled with marketSessionBounds close and rejects invalid calendar dates', () => {
    const postCasClose = Date.parse('2026-12-29T15:40:00+05:30');
    expect(isExpirySettled('2026-12-29', postCasClose - 1000)).toBe(false);
    expect(isExpirySettled('2026-12-29', postCasClose)).toBe(true);
    expect(isExpirySettled('2026-12-29', postCasClose + 30_000)).toBe(true);
    expect(timeToExpiryYears('2026-12-29', postCasClose)).toBe(0);

    // Pre-CAS close (before 2026-08-03) is 15:30 IST
    const preCasClose = Date.parse('2026-07-30T15:30:00+05:30');
    expect(isExpirySettled('2026-07-30', preCasClose - 1000)).toBe(false);
    expect(isExpirySettled('2026-07-30', preCasClose)).toBe(true);

    // Invalid calendar date must not be treated as a live future expiry
    expect(isExpirySettled('2027-02-30', postCasClose)).toBe(true);
    expect(filterLiveExpiries(['2027-02-30', '2027-03-30'], postCasClose)).toEqual(['2027-03-30']);
  });

  it('uses marketSessionBounds expiry close consistently in Demo Mode option pricing', async () => {
    const universe = [
      { symbol: 'NIFTY', name: 'Nifty 50', kind: 'index', exch: 'NSE', lot: 65 },
    ] as const;
    const demo = createDemoProvider(universe as never);
    const [expiry] = await demo.expiries(universe[0] as never);
    const chain = await demo.optionChain(universe[0] as never, expiry);
    const atmRow = chain.strikes.find((r: { strike: number }) => r.strike === chain.atm)!;

    // Verify the demo option price matches blackScholes evaluated with marketSessionBounds close (15:40 post-CAS)
    const expiryCloseMs = marketSessionBounds(Date.parse(`${expiry}T00:00:00Z`)).close;
    const yearsPostCas = Math.max(0, (expiryCloseMs - chain.at) / (365 * 86_400_000));
    const expectedCall = blackScholes(chain.spot, atmRow.strike, yearsPostCas, atmRow.call.iv / 100, true);
    expect(atmRow.call.ltp).toBeCloseTo(expectedCall.price, 1);

    // Confirm post-CAS expiry close is 15:40 IST (10 minutes after legacy 15:30 IST)
    expect(expiryCloseMs).toBe(Date.parse(`${expiry}T15:40:00+05:30`));
  });
});
