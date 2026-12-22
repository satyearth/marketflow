import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classify } from '@/domain/buildUp';
import { fmtOiLakh, fmtOiUnit, fmtPrice } from '@/domain/formatters';
import { combineMonths, futuresBuildUp, readFuturesWindow, type FuturesMonth, type FuturesSeries } from '@/domain/futuresModel';
import type { ContractMarket, ContractQuote, ContractSeries } from '@/domain/contractScanModel';
import { buildFuturesSummary } from '@/pages/futures/futuresAnalyticsModel';
import { buildMarketFlow, DEFAULT_FLOW_SETTINGS, type MarketFlow } from '@/pages/market-flow/marketFlowModel';
import { buildOptionChain } from '@/pages/option-chain/optionChainModel';
import type { Underlying } from '@/services/underlyings';

const mockOverviewState = vi.hoisted(() => ({ flow: null as MarketFlow | null }));

vi.mock('@/pages/market-flow/useMarketFlow', () => ({
  useMarketFlow: () => ({
    flow: mockOverviewState.flow,
    market: { at: Date.parse('2026-12-14T11:00:00+05:30'), date: '2026-12-14', series: [] },
    loading: false,
    error: null,
    provider: { id: 'demo', label: 'Demo market', alwaysLive: true, dataKind: 'simulated' },
    connectionState: 'demo_mode',
    futuresRead: 2,
    futuresTotal: 2,
    rescan: vi.fn(),
  }),
}));

vi.mock('@/pages/market-flow/feed', async importOriginal => {
  const actual = await importOriginal<typeof import('@/pages/market-flow/feed')>();
  return {
    ...actual,
    feedStatus: vi.fn().mockResolvedValue({
      configured: true,
      connectionState: 'demo_mode',
      provider: { id: 'demo', label: 'Demo market', alwaysLive: true, dataKind: 'simulated' },
      ready: true,
      lastError: null,
    }),
  };
});

import { OverviewPage } from '@/pages/overview/OverviewPage';

const DATE = '2026-10-30';
const OPEN = Date.parse(`${DATE}T09:15:00+05:30`);
const AT = Date.parse(`${DATE}T12:00:00+05:30`);
const EXPIRY = '2026-11-26';

const mkQuote = (
  strike: number,
  side: 'CE' | 'PE',
  overrides: Partial<ContractQuote> = {},
): ContractQuote => ({
  strike,
  side,
  ltp: 100,
  prevClose: 95,
  oi: 1000,
  prevOi: 900,
  volume: 500,
  prevVolumeLots: null,
  avgPrice: 100,
  iv: 15,
  bid: 99,
  ask: 101,
  bidQty: 75,
  askQty: 75,
  dayHigh: 110,
  dayLow: 90,
  lastTradeAt: AT,
  delta: null,
  ...overrides,
});

afterEach(() => {
  cleanup();
  mockOverviewState.flow = null;
});

describe('Phase 2 financial accuracy and numerical robustness', () => {
  it('returns em-dash for Infinity, -Infinity, and NaN in fmtOiUnit, fmtOiLakh, and fmtPrice', () => {
    for (const bad of [Infinity, -Infinity, NaN]) {
      expect(fmtOiUnit(bad, 'lakh')).toBe('—');
      expect(fmtOiUnit(bad, 'compact')).toBe('—');
      expect(fmtOiLakh(bad)).toBe('—');
      expect(fmtPrice(bad)).toBe('—');
    }
    expect(fmtOiUnit(0, 'compact')).toBe('0');
    expect(fmtOiLakh(0)).toBe('0');
    expect(fmtPrice(0)).toBe('0.00');
  });

  it('prevents Infinity prevClose or prevOi from leaking NaN or false build-up in futuresModel', () => {
    const infClose = combineMonths('TEST', [{
      date: EXPIRY,
      prevClose: Infinity,
      prevOi: 1000,
      candles: [{ at: OPEN, close: 105, oi: 900 }],
    }])!;
    expect(infClose.prevClose).toBeNull();
    expect(readFuturesWindow(infClose, 'day')).toBeNull();

    const infOi = combineMonths('TEST', [{
      date: EXPIRY,
      prevClose: 100,
      prevOi: Infinity,
      candles: [{ at: OPEN, close: 105, oi: 900 }],
    }])!;
    expect(infOi.prevOi).toBeNull();
    expect(readFuturesWindow(infOi, 'day')).toBeNull();

    expect(futuresBuildUp(Infinity, -100)).toBe('NEUTRAL');
    expect(futuresBuildUp(-Infinity, -100)).toBe('NEUTRAL');
    expect(futuresBuildUp(10, Infinity)).toBe('NEUTRAL');
    expect(futuresBuildUp(NaN, 100)).toBe('NEUTRAL');

    // Direct call with a manually crafted non-finite FuturesSeries
    const manual: FuturesSeries = {
      symbol: 'TEST',
      contractDate: EXPIRY,
      months: [EXPIRY],
      prevClose: Infinity,
      prevOi: 1000,
      candles: [{ at: OPEN, close: 105, oi: 900 }],
    };
    expect(readFuturesWindow(manual, 'day')).toBeNull();
    expect(readFuturesWindow({ ...manual, prevClose: 100, prevOi: Infinity }, 'day')).toBeNull();
    expect(readFuturesWindow({ ...manual, prevClose: 100, candles: [{ at: OPEN, close: Infinity, oi: 900 }] }, 'day')).toBeNull();
  });

  it('guards non-finite prevClose and prevOi in buildFuturesSummary', () => {
    const u: Underlying = { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 75, kind: 'index', exch: 'NSE' };
    const market: ContractMarket = {
      at: OPEN,
      date: DATE,
      minutes: [],
      series: [{
        symbol: 'NIFTY', kind: 'index', expiry: EXPIRY, lot: 75, lotSource: 'catalogue',
        at: OPEN, spot: 25000, spotPrevClose: 24900, atm: 25000, quotes: [],
      }],
    };
    const months: FuturesMonth[] = [{
      date: EXPIRY,
      prevClose: Infinity,
      prevOi: Infinity,
      candles: [{ at: OPEN, close: 25100, oi: 500_000 }],
    }];
    const sum = buildFuturesSummary(u, 'Indices', market, months)!;
    expect(sum.contracts[0].prevClose).toBeNull();
    expect(sum.contracts[0].priceChange).toBeNull();
    expect(sum.contracts[0].priceChangePct).toBeNull();
    expect(sum.contracts[0].prevOi).toBeNull();
    expect(sum.contracts[0].oiChange).toBeNull();
    expect(sum.contracts[0].oiChangePct).toBeNull();
    expect(sum.contracts[0].buildUp).toBeNull();
  });

  it('guards non-finite inputs and explicit priceChgPct in buildUp.classify()', () => {
    expect(classify(Infinity, 100, 10, 1000, '1d', 2)).toBe('NEUTRAL');
    expect(classify(-Infinity, -100, -10, 1000, '1d', -2)).toBe('NEUTRAL');
    expect(classify(10, Infinity, 10, 1000, '1d', 2)).toBe('NEUTRAL');
    expect(classify(10, 100, Infinity, 1000, '1d', 2)).toBe('NEUTRAL');
    expect(classify(10, 100, -Infinity, 1000, '1d', 2)).toBe('NEUTRAL');
    // Explicitly supplied non-finite priceChgPct must NOT fall back to rupee priceChg
    expect(classify(10, 100, 10, 1000, '1d', NaN)).toBe('NEUTRAL');
    expect(classify(10, 100, 10, 1000, '1d', Infinity)).toBe('NEUTRAL');
    expect(classify(10, 100, 10, 1000, '1d', -Infinity)).toBe('NEUTRAL');
    // Non-finite priceChg or oiChg even on a newly opened strike (prevOi === 0)
    expect(classify(Infinity, 100, 0, 0, '1d')).toBe('NEUTRAL');
    expect(classify(10, Infinity, 0, 0, '1d')).toBe('NEUTRAL');
    expect(classify(10, 100, 0, 0, '1d', NaN)).toBe('NEUTRAL');
    // Legitimate newly opened strike with finite inputs remains directional
    expect(classify(10, 100, Infinity, 0, '1d', 2)).toBe('LONG_BUILD');
  });

  it('rejects out-of-range vendor deltas and requires complete prevOi coverage for total OI changes', () => {
    const series: ContractSeries = {
      symbol: 'NIFTY', kind: 'index', expiry: EXPIRY, lot: 75, lotSource: 'catalogue',
      at: AT, spot: 25000, spotPrevClose: 24900, atm: 25000,
      quotes: [
        // Invalid vendor deltas: CE > 1 and PE > 0 (must NOT be accepted as 'vendor')
        mkQuote(24900, 'CE', { delta: 1.25, prevOi: 900 }),
        mkQuote(24900, 'PE', { delta: 0.35, prevOi: 800 }),
        // Invalid negative CE delta and < -1 PE delta without IV -> unavailable
        mkQuote(25000, 'CE', { delta: -0.1, iv: null, ltp: null, prevOi: null }),
        mkQuote(25000, 'PE', { delta: -1.4, iv: null, ltp: null, prevOi: 700 }),
        // Valid boundary vendor deltas
        mkQuote(25100, 'CE', { delta: 0, prevOi: 500 }),
        mkQuote(25100, 'PE', { delta: -1, prevOi: 400 }),
      ],
    };

    const snap = buildOptionChain(series);
    const r24900 = snap.rows.find(r => r.strike === 24900)!;
    expect(r24900.call!.greeksSource).toBe('model');
    expect(r24900.call!.delta!).toBeGreaterThanOrEqual(0);
    expect(r24900.call!.delta!).toBeLessThanOrEqual(1);
    expect(r24900.put!.greeksSource).toBe('model');
    expect(r24900.put!.delta!).toBeGreaterThanOrEqual(-1);
    expect(r24900.put!.delta!).toBeLessThanOrEqual(0);

    const r25000 = snap.rows.find(r => r.strike === 25000)!;
    expect(r25000.call!.delta).toBeNull();
    expect(r25000.call!.greeksSource).toBe('unavailable');
    expect(r25000.put!.delta).toBeNull();
    expect(r25000.put!.greeksSource).toBe('unavailable');

    const r25100 = snap.rows.find(r => r.strike === 25100)!;
    expect(r25100.call!.greeksSource).toBe('vendor');
    expect(r25100.call!.delta).toBe(0);
    expect(r25100.put!.greeksSource).toBe('vendor');
    expect(r25100.put!.delta).toBe(-1);

    // Partial call prevOi coverage (25000 CE has prevOi: null) -> totalCallOiChange is null;
    // all puts have prevOi -> totalPutOiChange equals (1000-800) + (1000-700) + (1000-400) = 1100.
    expect(snap.summary.totalCallOiChange).toBeNull();
    expect(snap.summary.totalPutOiChange).toBe(1100);
    expect(snap.summary.ivSkew).toBeCloseTo((snap.summary.meanPutIv ?? 0) - (snap.summary.meanCallIv ?? 0), 10);
  });

  it('nulls options.pcr in buildMarketFlow when series.ladder has missing strikes or legs', () => {
    const u: Underlying = { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 75, kind: 'index', exch: 'NSE' };
    const mkMarket = (ladder: number[], quotes: ContractQuote[], idle: ContractQuote[] = []): ContractMarket => ({
      at: AT, date: DATE, minutes: [], ladders: {},
      series: [{
        symbol: 'NIFTY', kind: 'index', expiry: EXPIRY, lot: 75, lotSource: 'catalogue',
        at: AT, spot: 25000, spotPrevClose: 24900, atm: 25000, ladder, quotes, idle,
      }],
    });

    // Strike 24800 missing from both quotes and idle
    const missingStrike = buildMarketFlow(
      mkMarket([24800, 25000], [mkQuote(25000, 'CE', { oi: 1000 }), mkQuote(25000, 'PE', { oi: 1500 })]),
      new Map(), [u], {}, DEFAULT_FLOW_SETTINGS, { now: AT },
    );
    expect(missingStrike.stocks[0].options.pcr).toBeNull();

    // Strike 24800 has CE only (PE missing)
    const missingLeg = buildMarketFlow(
      mkMarket(
        [24800, 25000],
        [mkQuote(24800, 'CE', { oi: 500 }), mkQuote(25000, 'CE', { oi: 1000 }), mkQuote(25000, 'PE', { oi: 1500 })],
      ),
      new Map(), [u], {}, DEFAULT_FLOW_SETTINGS, { now: AT },
    );
    expect(missingLeg.stocks[0].options.pcr).toBeNull();

    // Complete ladder coverage across quotes + idle (with explicit oi: 0)
    const complete = buildMarketFlow(
      mkMarket(
        [24800, 25000],
        [mkQuote(25000, 'CE', { oi: 1000 }), mkQuote(25000, 'PE', { oi: 1500 })],
        [mkQuote(24800, 'CE', { oi: 0 }), mkQuote(24800, 'PE', { oi: 0 })],
      ),
      new Map(), [u], {}, DEFAULT_FLOW_SETTINGS, { now: AT },
    );
    expect(complete.stocks[0].options.pcr).toBeCloseTo(1.5, 6);
  });

  it('formats negative OI changes in Overview oiGainers and positive changes in oiLosers without double signs', () => {
    const u: Underlying = { symbol: 'ALPHA', name: 'Alpha Ltd', apiKey: 'NSE:ALPHA', lot: 100, kind: 'stock', exch: 'NSE', sector: 'it', supported: true };
    const u2: Underlying = { symbol: 'BETA', name: 'Beta Ltd', apiKey: 'NSE:BETA', lot: 100, kind: 'stock', exch: 'NSE', sector: 'it', supported: true };
    const mkStock = (symbol: string, oi: number, oiChange: number, oiChangePct: number) => ({
      symbol, name: symbol, kind: 'stock' as const, sector: 'it', sectorLabel: 'IT', lot: 100, expiry: EXPIRY,
      spot: 1000, prevClose: 1000, spotChangePct: 0,
      fut: {
        contractDate: EXPIRY, months: [EXPIRY], price: 1005, priceFrom: 1000, priceChange: 5, priceChangePct: 0.5,
        oi, oiFrom: oi - oiChange, oiChange, oiChangePct, from: null, to: AT, buildUp: 'SHORT_COVER' as const,
      },
      futDay: null, futHour: null, futQuarter: null, futures: 'read' as const,
      changePct: 0.5, source: 'futures' as const, oiChangePct, buildUp: 'SHORT_COVER' as const, side: 'bullish' as const,
      options: { putOi: 1000, callOi: 1000, putOiAdded: 0, callOiAdded: 0, pcr: 1 },
      support: null, support2: null, resistance: null, resistance2: null, zone: null, profile: [], zoneNote: null,
      checks: [], strength: 0.5, rank: 1, candles: [],
    });

    // Case 1: all stocks negative -> oiGainers contains negative values
    mockOverviewState.flow = {
      asOf: AT, date: DATE, window: 'day', floorPct: 0.5,
      stocks: [mkStock('ALPHA', 980, -20, -2.0)],
      sectors: [], bullish: [], bearish: [], rangebound: [], unread: [],
      buckets: { LONG_BUILD: [], SHORT_BUILD: [], SHORT_COVER: [], LONG_UNWIND: [] },
      featured: { bullish: [], bearish: [] },
      futures: { read: 1, unavailable: 0, failed: 0, pending: 0, total: 1, latestAt: AT },
      provisional: false,
    };
    const { container } = render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/overview'] },
        createElement(Routes, null, createElement(Route, { path: '/overview', element: createElement(OverviewPage, { universe: [u] }) })),
      ),
    );
    expect(container.textContent).not.toContain('+-');
    expect(screen.getAllByText('−20 (−2.0%)').length).toBe(2);

    // Case 2: all stocks positive -> oiLosers also renders explicit + sign
    cleanup();
    mockOverviewState.flow = {
      asOf: AT, date: DATE, window: 'day', floorPct: 0.5,
      stocks: [mkStock('BETA', 1020, 20, 2.0)],
      sectors: [], bullish: [], bearish: [], rangebound: [], unread: [],
      buckets: { LONG_BUILD: [], SHORT_BUILD: [], SHORT_COVER: [], LONG_UNWIND: [] },
      featured: { bullish: [], bearish: [] },
      futures: { read: 1, unavailable: 0, failed: 0, pending: 0, total: 1, latestAt: AT },
      provisional: false,
    };
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/overview'] },
        createElement(Routes, null, createElement(Route, { path: '/overview', element: createElement(OverviewPage, { universe: [u2] }) })),
      ),
    );
    expect(screen.getAllByText('+20 (+2.0%)').length).toBe(2);
  });
});
