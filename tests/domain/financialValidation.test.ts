import { describe, expect, it } from 'vitest';
import { classify } from '@/domain/buildUp';
import { fmtLevel } from '@/domain/formatters';
import { combineMonths, futuresBuildUp, readFuturesWindow, type FuturesMonth } from '@/domain/futuresModel';
import { buildMarketFlow, DEFAULT_FLOW_SETTINGS, heaviestLevels, levelText, readZone, STRENGTH_WEIGHTS, type FlowCandle } from '@/pages/market-flow/marketFlowModel';
import type { ContractMarket, ContractSeries } from '@/domain/contractScanModel';
import type { Underlying } from '@/services/underlyings';
// @ts-expect-error ESM server module
import { blackScholes } from '../../server/providers/demo.mjs';
// @ts-expect-error ESM server module
import { nearestStrikes } from '../../server/archive.mjs';

const DATE = '2026-10-30';
const OPEN = Date.parse(`${DATE}T09:15:00+05:30`);
const MIN = 60_000;

describe('Phase 2: Financial Reference-Value Validation', () => {
  it('cancels expiry-week rollovers across multiple futures months (combineMonths)', () => {
    // Month 1 drops 10,000 OI while Month 2 gains 12,000 OI => net +2,000 OI
    const near: FuturesMonth = {
      date: '2026-11-24',
      prevClose: 1000,
      prevOi: 50_000,
      candles: [
        { at: OPEN, close: 1005, oi: 45_000 },
        { at: OPEN + MIN, close: 1010, oi: 40_000 },
      ],
    };
    const next: FuturesMonth = {
      date: '2026-12-29',
      prevClose: 1008,
      prevOi: 10_000,
      candles: [
        // No print at OPEN: carries forward prevOi 10,000; prints at OPEN + MIN
        { at: OPEN + MIN, close: 1018, oi: 22_000 },
      ],
    };
    const combined = combineMonths('RELIANCE', [near, next])!;
    expect(combined.prevClose).toBe(1000);
    expect(combined.prevOi).toBe(60_000);
    expect(combined.candles[0].oi).toBe(55_000);
    expect(combined.candles[1].oi).toBe(62_000);

    const reading = readFuturesWindow(combined, 'day')!;
    // Price: 1010 vs 1000 => +10 (+1.0%); OI: 62,000 vs 60,000 => +2,000 (+3.333...%)
    expect(reading.priceChange).toBe(10);
    expect(reading.priceChangePct).toBeCloseTo(1.0, 6);
    expect(reading.oiChange).toBe(2000);
    expect(reading.oiChangePct).toBeCloseTo((2000 / 60_000) * 100, 6);
    expect(reading.buildUp).toBe('LONG_BUILD');
  });

  it('handles zero OI baseline, zero/invalid prices, and intraday tolerance gaps safely', () => {
    const zeroOi = combineMonths('TEST', [{
      date: '2026-11-24',
      prevClose: 100,
      prevOi: 0,
      candles: [{ at: OPEN, close: 102, oi: 500 }],
    }])!;
    const r0 = readFuturesWindow(zeroOi, 'day')!;
    expect(r0.oiChangePct).toBeNull();
    expect(r0.buildUp).toBe('LONG_BUILD');

    const zeroPrevClose = combineMonths('TEST', [{
      date: '2026-11-24',
      prevClose: 0,
      prevOi: 1000,
      candles: [{ at: OPEN, close: 102, oi: 1100 }],
    }])!;
    expect(zeroPrevClose.prevClose).toBeNull();
    expect(readFuturesWindow(zeroPrevClose, 'day')).toBeNull();

    // 15m window with a 20-minute gap (exceeds 150s tolerance) => null
    const gapped = combineMonths('TEST', [{
      date: '2026-11-24',
      prevClose: 100,
      prevOi: 1000,
      candles: [
        { at: OPEN, close: 100, oi: 1000 },
        { at: OPEN + 20 * MIN, close: 102, oi: 1100 },
      ],
    }])!;
    expect(readFuturesWindow(gapped, '15m')).toBeNull();
  });

  it('classifies all four build-ups and respects noise floors', () => {
    expect(futuresBuildUp(1, 100)).toBe('LONG_BUILD');
    expect(futuresBuildUp(-1, 100)).toBe('SHORT_BUILD');
    expect(futuresBuildUp(1, -100)).toBe('SHORT_COVER');
    expect(futuresBuildUp(-1, -100)).toBe('LONG_UNWIND');
    expect(futuresBuildUp(0, 100)).toBe('NEUTRAL');
    expect(futuresBuildUp(1, 0)).toBe('NEUTRAL');

    // Noise floor for 1d: oiPct >= 2, pricePct >= 0.5
    expect(classify(1, 50, 1.5, 1000, '1d', 1.0)).toBe('NEUTRAL');
    expect(classify(1, 50, 2.5, 1000, '1d', 0.4)).toBe('NEUTRAL');
    expect(classify(1, 50, 2.5, 1000, '1d', 0.6)).toBe('LONG_BUILD');
  });

  it('computes exact PCR, Support/Resistance levels, 15m accumulation zone, and strength score', () => {
    const universe: Underlying[] = [
      { symbol: 'AAA', name: 'AAA Ltd', apiKey: 'NSE:AAA', lot: 100, kind: 'stock', exch: 'NSE', sector: 'it' },
      { symbol: 'BBB', name: 'BBB Ltd', apiKey: 'NSE:BBB', lot: 100, kind: 'stock', exch: 'NSE', sector: 'it' },
      { symbol: 'CCC', name: 'CCC Ltd', apiKey: 'NSE:CCC', lot: 100, kind: 'stock', exch: 'NSE', sector: 'it' },
    ];
    const seriesFor = (symbol: string, spot: number, prevClose: number): ContractSeries => ({
      symbol, kind: 'stock', expiry: '2026-11-24', lot: 100, lotSource: 'catalogue', at: OPEN + 30 * MIN,
      spot, spotPrevClose: prevClose, atm: spot,
      quotes: [
        { strike: 95, side: 'PE', ltp: 2, prevClose: 3, oi: 5000, prevOi: 4000, volume: 100, prevVolumeLots: null, avgPrice: 2, iv: 15, bid: 2, ask: 2.1, bidQty: 100, askQty: 100, dayHigh: 3, dayLow: 1.9, lastTradeAt: null, delta: -0.2 },
        { strike: 90, side: 'PE', ltp: 1, prevClose: 1.5, oi: 3000, prevOi: 2500, volume: 50, prevVolumeLots: null, avgPrice: 1, iv: 16, bid: 1, ask: 1.1, bidQty: 100, askQty: 100, dayHigh: 1.5, dayLow: 0.9, lastTradeAt: null, delta: -0.1 },
        { strike: 105, side: 'CE', ltp: 2, prevClose: 1.5, oi: 4000, prevOi: 3500, volume: 100, prevVolumeLots: null, avgPrice: 2, iv: 14, bid: 2, ask: 2.1, bidQty: 100, askQty: 100, dayHigh: 2.5, dayLow: 1.4, lastTradeAt: null, delta: 0.25 },
      ],
    });
    const market: ContractMarket = {
      at: OPEN + 30 * MIN, date: DATE, minutes: [],
      series: [seriesFor('AAA', 102, 100), seriesFor('BBB', 101, 100), seriesFor('CCC', 98, 100)],
    };
    const mkCandles = (startClose: number, endClose: number, startOi: number, endOi: number): FlowCandle[] =>
      Array.from({ length: 20 }, (_, i) => ({
        at: OPEN + i * MIN,
        close: startClose + ((endClose - startClose) * i) / 19,
        oi: startOi + ((endOi - startOi) * i) / 19,
      }));
    const futures = new Map([
      ['AAA', combineMonths('AAA', [{ date: '2026-11-24', prevClose: 100, prevOi: 1000, candles: mkCandles(100, 104, 1000, 1200) }])!],
      ['BBB', combineMonths('BBB', [{ date: '2026-11-24', prevClose: 100, prevOi: 1000, candles: mkCandles(100, 101, 1000, 1050) }])!],
      ['CCC', combineMonths('CCC', [{ date: '2026-11-24', prevClose: 100, prevOi: 1000, candles: mkCandles(100, 98, 1000, 1100) }])!],
    ]);

    const flow = buildMarketFlow(market, futures, universe, { it: 'IT' }, DEFAULT_FLOW_SETTINGS, { now: OPEN + 30 * MIN });
    const aaa = flow.bullish.find(s => s.symbol === 'AAA')!;
    // PCR = (5000 + 3000) / 4000 = 2.0
    expect(aaa.options.pcr).toBeCloseTo(2.0, 6);
    expect(aaa.support?.strike).toBe(95);
    expect(aaa.support2?.strike).toBe(90);
    expect(aaa.resistance?.strike).toBe(105);
    expect(aaa.zone).not.toBeNull();
    // Sector median of [+4%, +1%, -2%] = +1%
    expect(flow.sectors[0].changePct).toBeCloseTo(1.0, 6);
    // AAA is top of 2 bullish stocks => move percentile = 1, conviction percentile = 1
    const expectedStrength = STRENGTH_WEIGHTS.move * 1 + STRENGTH_WEIGHTS.conviction * 1 + STRENGTH_WEIGHTS.checks * (aaa.checks.filter(c => c.pass).length / aaa.checks.filter(c => c.pass != null).length);
    expect(aaa.strength).toBeCloseTo(expectedStrength, 6);

    const [s1, s2] = heaviestLevels(market.series[0], 'PE', 102);
    expect(s1?.distancePct).toBeCloseTo(((95 - 102) / 102) * 100, 6);
    expect(s2?.strike).toBe(90);
    expect(readZone([], 'bullish').zone).toBeNull();
  });

  it('satisfies Black-Scholes put-call parity with risk-free rate in demo.mjs', () => {
    const spot = 25000;
    const strike = 25000;
    const years = 30 / 365;
    const vol = 0.15;
    const r = 0.065;
    const call = blackScholes(spot, strike, years, vol, true, r);
    const put = blackScholes(spot, strike, years, vol, false, r);
    // Put-call parity: C - P = S - K * exp(-r * T)
    expect(call.price - put.price).toBeCloseTo(spot - strike * Math.exp(-r * years), 6);
    expect(call.delta - put.delta).toBeCloseTo(1, 6);
  });

  it('does not mutate input rows in nearestStrikes', () => {
    const input = [{ strike: 120 }, { strike: 100 }, { strike: 110 }];
    const snapshot = input.map(x => ({ ...x }));
    const out = nearestStrikes(input, 110);
    expect(input).toEqual(snapshot);
    expect(out.map((x: { strike: number }) => x.strike)).toEqual([100, 110, 120]);
  });

  it('preserves exact fractional strike precision in fmtLevel and levelText', () => {
    expect(fmtLevel(52.5)).toBe('52.5');
    expect(fmtLevel(57.5)).toBe('57.5');
    expect(fmtLevel(105.05)).toBe('105.05');
    expect(fmtLevel(24150)).toBe('24150');
    expect(levelText(52.5)).toBe('52.5');
    expect(levelText(24150)).toBe('24150');
  });

  it('includes rangebound measured futures in oiBreadth without conflating direction floor', () => {
    const market: ContractMarket = {
      at: OPEN + 20 * MIN,
      date: DATE,
      series: [{
        symbol: 'NIFTY', kind: 'index', expiry: '2026-11-24', lot: 65, lotSource: 'catalogue',
        at: OPEN + 20 * MIN, spot: 25040, spotPrevClose: 25000, atm: 25000,
        quotes: [
          { strike: 25000, side: 'PE', ltp: 100, prevClose: 100, oi: 1200, prevOi: 1000, volume: 10, prevVolumeLots: 0, avgPrice: 100, iv: 14, delta: -0.5, bid: 99, ask: 101, bidQty: 1, askQty: 1, dayHigh: 100, dayLow: 100, lastTradeAt: OPEN },
          { strike: 25000, side: 'CE', ltp: 110, prevClose: 100, oi: 1000, prevOi: 900, volume: 10, prevVolumeLots: 0, avgPrice: 110, iv: 14, delta: 0.5, bid: 109, ask: 111, bidQty: 1, askQty: 1, dayHigh: 110, dayLow: 110, lastTradeAt: OPEN },
        ],
      }],
      minutes: [],
      ladders: {},
    };
    const universe: Underlying[] = [{ symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 65, kind: 'index', exch: 'NSE' }];
    const futures = new Map([
      ['NIFTY', combineMonths('NIFTY', [{
        date: '2026-11-24', prevClose: 25000, prevOi: 1000,
        candles: [
          { at: OPEN, close: 25010, oi: 1050 },
          { at: OPEN + 19 * MIN, close: 25040, oi: 1150 },
        ],
      }])!],
    ]);
    // NIFTY +0.16% is inside +/-0.5% rangebound floor, but futures P>0 & OI>0 -> LONG_BUILD.
    const flow = buildMarketFlow(market, futures, universe, {}, DEFAULT_FLOW_SETTINGS, { now: OPEN + 20 * MIN });
    expect(flow.rangebound.map(s => s.symbol)).toEqual(['NIFTY']);
    expect(flow.rangebound[0].buildUp).toBe('LONG_BUILD');
    expect(flow.rangebound[0].strength).toBeNull();
    expect(flow.oiBreadth).toEqual({
      total: 1, longBuild: 1, shortBuild: 0, shortCover: 0, longUnwind: 0, neutral: 0, insufficient: 0,
    });
  });
});
