import type { Underlying } from '@/services/underlyings';
import { csvCell } from '@/domain/csv';
import type { ContractMarket } from '@/domain/contractScanModel';
import { combineMonths, futuresBuildUp, normaliseMonthCandles, type FuturesBuildUp, type FuturesMonth } from '@/domain/futuresModel';
import { nearSeries } from '@/pages/market-flow/marketFlowModel';

/**
 * Pure analytical engine for Futures Analytics (Phase 4.1).
 * Reuses combineMonths() for rollover-aware multi-month OI aggregation
 * and compares near, next, and far contracts strictly in consistent units.
 */

export interface FuturesContractRow {
  symbol: string;
  name: string;
  kind: 'index' | 'stock';
  sector: string;
  sectorLabel: string;
  lot: number;
  monthIndex: 0 | 1 | 2;
  monthLabel: 'Near' | 'Next' | 'Far';
  expiry: string;
  daysToExpiry: number;
  price: number | null;
  prevClose: number | null;
  priceChange: number | null;
  priceChangePct: number | null;
  spot: number;
  basis: number | null;
  basisPct: number | null;
  basisKind: 'premium' | 'discount' | 'par' | 'unavailable';
  annualizedCarryPct: number | null;
  oi: number | null;
  prevOi: number | null;
  oiChange: number | null;
  oiChangePct: number | null;
  volume: number | null;
  buildUp: FuturesBuildUp | null;
  candles: Array<{ at: number; close: number; oi: number }>;
}

export interface FuturesRolloverSummary {
  symbol: string;
  nearExpiry: string | null;
  totalOi: number | null;
  nearOi: number | null;
  nextAndFarOi: number | null;
  rolloverSharePct: number | null;
  combinedPrevOi: number | null;
  combinedOiChangePct: number | null;
  contracts: FuturesContractRow[];
}

const MONTH_LABEL: Record<0 | 1 | 2, 'Near' | 'Next' | 'Far'> = { 0: 'Near', 1: 'Next', 2: 'Far' };

export function daysUntilExpiry(expiry: string, sessionDate: string): number {
  const expMs = Date.parse(`${expiry}T00:00:00Z`);
  const sesMs = Date.parse(`${sessionDate}T00:00:00Z`);
  if (!Number.isFinite(expMs) || !Number.isFinite(sesMs)) return 0;
  return Math.max(0, Math.round((expMs - sesMs) / 86_400_000));
}

export function computeBasisAndCarry(futuresPrice: number | null, spot: number, dte: number) {
  if (!Number.isFinite(spot) || !Number.isFinite(futuresPrice) || futuresPrice == null || !(futuresPrice > 0) || !(spot > 0)) {
    return { basis: null, basisPct: null, basisKind: 'unavailable' as const, annualizedCarryPct: null };
  }
  const basis = futuresPrice - spot;
  const basisPct = (basis / spot) * 100;
  const basisKind = Math.abs(basisPct) < 0.01 ? ('par' as const) : basis > 0 ? ('premium' as const) : ('discount' as const);
  const annualizedCarryPct = dte > 0 ? basisPct * (365 / dte) : null;
  return { basis, basisPct, basisKind, annualizedCarryPct };
}

export function buildFuturesSummary(
  u: Underlying,
  sectorLabel: string,
  market: ContractMarket,
  months: readonly FuturesMonth[] | null | undefined,
): FuturesRolloverSummary | null {
  const series = nearSeries(market, u.symbol);
  if (!series || !months?.length) return null;

  const sortedMonths = [...months].filter(m => {
    const ms = Date.parse(m.date + 'T00:00:00Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === m.date && m.date >= market.date;
  }).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
  if (!sortedMonths.length) return null;
  const contracts: FuturesContractRow[] = [];
  let totalOi = 0;
  let nearOi = 0;
  let nearExpiry: string | null = null;

  sortedMonths.forEach((m, idx) => {
    const mi = (idx <= 2 ? idx : 2) as 0 | 1 | 2;
    const candles = normaliseMonthCandles(m.candles);
    const last = candles.at(-1);
    const price = last && Number.isFinite(last.close) && last.close > 0 ? last.close : null;
    const prevClose = m.prevClose != null && Number.isFinite(m.prevClose) && m.prevClose > 0 ? m.prevClose : null;
    const priceChange = price != null && prevClose != null ? price - prevClose : null;
    const priceChangePct = priceChange != null && prevClose != null ? (priceChange / prevClose) * 100 : null;
    const oi = last && Number.isFinite(last.oi) && last.oi >= 0 ? last.oi : null;
    const prevOi = m.prevOi != null && Number.isFinite(m.prevOi) && m.prevOi >= 0 ? m.prevOi : null;
    const oiChange = oi != null && prevOi != null ? oi - prevOi : null;
    const oiChangePct = oiChange != null && prevOi != null && prevOi > 0 ? (oiChange / prevOi) * 100 : null;
    const dte = daysUntilExpiry(m.date, market.date);
    const { basis, basisPct, basisKind, annualizedCarryPct } = computeBasisAndCarry(price, series.spot, dte);
    const buildUp = priceChange != null && oiChange != null ? futuresBuildUp(priceChange, oiChange) : null;
    const rawVol = (m as FuturesMonth & { volume?: number }).volume;
    const volume = typeof rawVol === 'number' && Number.isFinite(rawVol) && rawVol >= 0 ? rawVol : null;

    if (oi != null) {
      totalOi += oi;
      if (mi === 0) nearOi = oi;
    }
    if (mi === 0) nearExpiry = m.date;

    contracts.push({
      symbol: u.symbol,
      name: u.name,
      kind: u.kind,
      sector: u.kind === 'index' ? 'index' : (u.sector ?? 'other'),
      sectorLabel: u.kind === 'index' ? 'Indices' : sectorLabel,
      lot: u.lot,
      monthIndex: mi,
      monthLabel: MONTH_LABEL[mi],
      expiry: m.date,
      daysToExpiry: dte,
      price,
      prevClose,
      priceChange,
      priceChangePct,
      spot: series.spot,
      basis,
      basisPct,
      basisKind,
      annualizedCarryPct,
      oi,
      prevOi,
      oiChange,
      oiChangePct,
      volume,
      buildUp,
      candles,
    });
  });

  const combined = combineMonths(u.symbol, sortedMonths);
  const combinedLast = combined?.candles.at(-1);
  const combinedOiChangePct = combinedLast && combined?.prevOi != null && combined.prevOi > 0
    ? ((combinedLast.oi - combined.prevOi) / combined.prevOi) * 100
    : null;
  const complete = contracts.every(c => c.oi != null);
  const nextAndFarOi = Math.max(0, totalOi - nearOi);
  const rolloverSharePct = complete && contracts.length > 1 && totalOi > 0 ? (nextAndFarOi / totalOi) * 100 : null;

  return {
    symbol: u.symbol,
    nearExpiry,
    totalOi: complete ? totalOi : null,
    nearOi: contracts[0].oi,
    nextAndFarOi: complete && contracts.length > 1 ? nextAndFarOi : null,
    rolloverSharePct,
    combinedPrevOi: combined?.prevOi ?? null,
    combinedOiChangePct,
    contracts,
  };
}

export function futuresToCsv(rows: readonly FuturesContractRow[]): string {
  const header = ['Symbol', 'Month', 'Expiry', 'DTE', 'Lot', 'FuturesPrice', 'SpotPrice', 'PriceChgPct', 'Basis', 'BasisPct', 'AnnCarryPct', 'OI', 'OIChgPct', 'BuildUp'].join(',');
  const n = (v: number | null, d = 2) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(d));
  const lines = rows.map(r => [
    csvCell(r.symbol), csvCell(r.monthLabel), csvCell(r.expiry), r.daysToExpiry, r.lot,
    n(r.price), n(r.spot), n(r.priceChangePct), n(r.basis), n(r.basisPct), n(r.annualizedCarryPct),
    r.oi != null && Number.isFinite(r.oi) ? Math.round(r.oi) : '', n(r.oiChangePct), csvCell(r.buildUp ?? ''),
  ].join(','));
  return [header, ...lines].join('\n');
}
