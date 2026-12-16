import { describe, expect, it } from 'vitest';
import type { FlowStock, MarketFlow } from '@/pages/market-flow/marketFlowModel';
import { classifyOiRow, filterAndSortOiStocks, oiLeaders, oiScannerToCsv, sectorOiBreakdown, summarizeOiBreadth } from '@/pages/open-interest/oiAnalyticsModel';

const mkStock = (symbol: string, buildUp: FlowStock['buildUp'], changePct: number, oiChangePct: number | null, futures: FlowStock['futures'] = 'read'): FlowStock => ({
  symbol, name: `${symbol} Ltd`, kind: 'stock', sector: 'it', sectorLabel: 'IT Services', lot: 100, expiry: '2026-11-26',
  spot: 1000, prevClose: 990, spotChangePct: changePct, fut: null, futDay: null, futHour: null, futQuarter: null,
  futures, changePct, source: futures === 'read' ? 'futures' : 'spot', oiChangePct, buildUp,
  side: changePct > 0.5 ? 'bullish' : changePct < -0.5 ? 'bearish' : 'rangebound',
  options: { putOi: 1000, callOi: 1000, putOiAdded: 100, callOiAdded: 50, pcr: 1 },
  support: null, support2: null, resistance: null, resistance2: null, zone: null, profile: [], zoneNote: null,
  checks: [], strength: Math.abs(changePct) / 10, rank: 1, candles: [],
});

describe('Phase 4: Open Interest Analytics', () => {
  const stocks = [
    mkStock('INFY', 'LONG_BUILD', 2.5, 12.0),
    mkStock('TCS', 'SHORT_BUILD', -2.0, 8.0),
    mkStock('WIPRO', 'SHORT_COVER', 1.2, -5.0),
    mkStock('HCLTECH', 'LONG_UNWIND', -1.0, -4.0),
    mkStock('TECHM', null, 0.2, null, 'unavailable'),
  ];
  const flow: MarketFlow = {
    asOf: 1, date: '2026-10-30', window: 'day', floorPct: 0.5, stocks,
    sectors: [{ id: 'it', label: 'IT Services', count: 5, bullish: 2, bearish: 2, rangebound: 1, unread: 0, lean: 'mixed', changePct: 0.2, symbols: stocks.map(s => s.symbol) }],
    bullish: [stocks[0], stocks[2]], bearish: [stocks[1], stocks[3]], rangebound: [stocks[4]], unread: [],
    buckets: { LONG_BUILD: [stocks[0]], SHORT_BUILD: [stocks[1]], SHORT_COVER: [stocks[2]], LONG_UNWIND: [stocks[3]] },
    featured: { bullish: [stocks[0]], bearish: [stocks[1]] },
    futures: { read: 4, unavailable: 1, failed: 0, pending: 0, total: 5, latestAt: 1 },
    provisional: false,
  };

  it('classifies insufficient data separately and summarizes breadth accurately', () => {
    expect(classifyOiRow(stocks[4])).toBe('INSUFFICIENT');
    const b = summarizeOiBreadth(stocks);
    expect(b).toEqual({ total: 5, longBuild: 1, shortBuild: 1, shortCover: 1, longUnwind: 1, neutral: 0, insufficient: 1 });
  });

  it('filters, sorts, computes leaders, sector median OI, and CSV export', () => {
    const filtered = filterAndSortOiStocks(flow, { search: '', sector: 'all', buildUp: 'LONG_BUILD', minAbsPricePct: 2, minAbsOiPct: 10 }, 'oi_desc');
    expect(filtered.map(s => s.symbol)).toEqual(['INFY']);

    const leaders = oiLeaders(stocks, 2);
    expect(leaders.oiGainers.map(s => s.symbol)).toEqual(['INFY', 'TCS']);
    expect(leaders.oiLosers.map(s => s.symbol)).toEqual(['WIPRO', 'HCLTECH']);

    const sec = sectorOiBreakdown(flow);
    // Median of [-5, -4, 8, 12] = (-4 + 8) / 2 = +2.0
    expect(sec[0].medianOiPct).toBeCloseTo(2.0, 6);
    expect(sec[0].insufficient).toBe(1);
    expect(sec[0].neutral).toBe(0);

    const csv = oiScannerToCsv(stocks);
    expect(csv.split('\n')).toHaveLength(6);

    const injCsv = oiScannerToCsv([mkStock('=SUM(1,1)', 'LONG_BUILD', 1, 5)]);
    expect(injCsv.split('\n')[1].startsWith(`"'=SUM(1,1)"`)).toBe(true);
  });
});
