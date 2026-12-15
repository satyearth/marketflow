import { describe, expect, it } from 'vitest';
import type { Underlying } from '@/lib/underlyings';
import type { ContractMarket } from '../options-scanner/contractScanModel';
import type { FuturesMonth } from '../options-scanner/futuresModel';
import { buildFuturesSummary, computeBasisAndCarry, daysUntilExpiry, futuresToCsv } from './futuresAnalyticsModel';

const DATE = '2026-10-30';
const OPEN = Date.parse(`${DATE}T09:15:00+05:30`);

describe('Phase 4: Futures Analytics & Carry Validation', () => {
  it('computes exact basis, basis%, premium/discount, and annualized carry', () => {
    const res = computeBasisAndCarry(25150, 25000, 30);
    expect(res.basis).toBe(150);
    expect(res.basisPct).toBeCloseTo(0.6, 6);
    expect(res.basisKind).toBe('premium');
    expect(res.annualizedCarryPct).toBeCloseTo(0.6 * (365 / 30), 6);

    const disc = computeBasisAndCarry(24900, 25000, 30);
    expect(disc.basisKind).toBe('discount');
    expect(computeBasisAndCarry(null, 25000, 30).basis).toBeNull();
  });

  it('computes multi-month rollover share, DTE, and CSV export without fabricating missing volume', () => {
    const u: Underlying = { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 75, kind: 'index', exch: 'NSE' };
    const market: ContractMarket = {
      at: OPEN, date: DATE, minutes: [],
      series: [{ symbol: 'NIFTY', kind: 'index', expiry: '2026-11-29', lot: 75, lotSource: 'catalogue', at: OPEN, spot: 25000, spotPrevClose: 24900, atm: 25000, quotes: [] }],
    };
    const months: FuturesMonth[] = [
      { date: '2026-11-29', prevClose: 25050, prevOi: 800_000, candles: [{ at: OPEN, close: 25150, oi: 750_000 }] },
      { date: '2026-12-29', prevClose: 25200, prevOi: 150_000, candles: [{ at: OPEN, close: 25300, oi: 250_000 }] },
    ];
    const sum = buildFuturesSummary(u, 'Indices', market, months)!;
    expect(sum.totalOi).toBe(1_000_000);
    expect(sum.nearOi).toBe(750_000);
    expect(sum.nextAndFarOi).toBe(250_000);
    expect(sum.rolloverSharePct).toBeCloseTo(25.0, 6);
    // Combined OI: 1,000,000 vs 950,000 => +5.263%
    expect(sum.combinedOiChangePct).toBeCloseTo((50_000 / 950_000) * 100, 6);
    expect(sum.contracts[0].volume).toBeNull(); // never fabricated
    expect(daysUntilExpiry('2026-11-29', DATE)).toBe(30);

    const csv = futuresToCsv(sum.contracts);
    expect(csv.split('\n')).toHaveLength(3);
  });

  it('computes independent futures metrics for BSE indices (SENSEX) and individual F&O stocks (RELIANCE)', () => {
    const sensex: Underlying = { symbol: 'SENSEX', name: 'BSE Sensex', apiKey: 'BSE:SENSEX', lot: 20, kind: 'index', exch: 'BSE' };
    const reliance: Underlying = { symbol: 'RELIANCE', name: 'Reliance Industries', apiKey: 'NSE:RELIANCE', lot: 500, kind: 'stock', exch: 'NSE', sector: 'oil-gas' };
    const market: ContractMarket = {
      at: OPEN, date: DATE, minutes: [],
      series: [
        { symbol: 'SENSEX', kind: 'index', expiry: '2026-11-26', lot: 20, lotSource: 'catalogue', at: OPEN, spot: 88000, spotPrevClose: 87600, atm: 88000, quotes: [] },
        { symbol: 'RELIANCE', kind: 'stock', expiry: '2026-11-24', lot: 500, lotSource: 'catalogue', at: OPEN, spot: 1400, spotPrevClose: 1380, atm: 1400, quotes: [] },
      ],
    };
    const sSum = buildFuturesSummary(sensex, 'Oil & Gas', market, [
      { date: '2026-11-26', prevClose: 87700, prevOi: 40_000, candles: [{ at: OPEN, close: 88220, oi: 44_000 }] },
    ])!;
    expect(sSum.contracts[0]).toMatchObject({ symbol: 'SENSEX', kind: 'index', sector: 'index', sectorLabel: 'Indices', lot: 20, buildUp: 'LONG_BUILD' });
    expect(sSum.contracts[0].basis).toBeCloseTo(220, 6);

    const rSum = buildFuturesSummary(reliance, 'Oil & Gas', market, [
      { date: '2026-11-24', prevClose: 1385, prevOi: 500_000, candles: [{ at: OPEN, close: 1414, oi: 550_000 }] },
    ])!;
    expect(rSum.contracts[0]).toMatchObject({ symbol: 'RELIANCE', kind: 'stock', sector: 'oil-gas', sectorLabel: 'Oil & Gas', lot: 500, buildUp: 'LONG_BUILD' });
    expect(rSum.contracts[0].basis).toBeCloseTo(14, 6);
  });

  it('sorts unsorted months and deduplicates out-of-order candle timestamps safely, with CSV formula escaping', () => {
    const u: Underlying = { symbol: '=HYPERLINK("x")', name: 'BadTicker', apiKey: 'NSE:X', lot: 100, kind: 'stock', exch: 'NSE' };
    const market: ContractMarket = {
      at: OPEN, date: DATE, minutes: [],
      series: [{ symbol: '=HYPERLINK("x")', kind: 'stock', expiry: '2026-11-24', lot: 100, lotSource: 'catalogue', at: OPEN, spot: 100, spotPrevClose: 95, atm: 100, quotes: [] }],
    };
    // Far month provided first intentionally; duplicate OPEN timestamp in near month with later value winning
    const months: FuturesMonth[] = [
      { date: '2026-12-29', prevClose: 102, prevOi: 5000, candles: [{ at: OPEN + 60_000, close: 104, oi: 6000 }] },
      {
        date: '2026-11-24',
        prevClose: 96,
        prevOi: 20_000,
        candles: [
          { at: OPEN + 60_000, close: 101, oi: 21_000 },
          { at: OPEN, close: 99, oi: 20_100 },
          { at: OPEN, close: 100, oi: 20_500 },
        ],
      },
    ];
    const sum = buildFuturesSummary(u, 'IT', market, months)!;
    expect(sum.nearExpiry).toBe('2026-11-24');
    expect(sum.contracts.map(c => c.monthLabel)).toEqual(['Near', 'Next']);
    expect(sum.contracts[0].candles).toEqual([
      { at: OPEN, close: 100, oi: 20_500 },
      { at: OPEN + 60_000, close: 101, oi: 21_000 },
    ]);
    const csv = futuresToCsv(sum.contracts);
    expect(csv.split('\n')[1].startsWith(`"'=HYPERLINK`)).toBe(true);
  });
});
