import { csvCell } from '@/domain/csv';
import type { FlowStock, MarketFlow } from '@/pages/market-flow/marketFlowModel';

/**
 * Pure Open Interest Analytics engine (Phase 4.2).
 * Directly consumes `MarketFlow` built by `buildMarketFlow()` so build-up,
 * rollover-aware OI, conviction, and sector lean never diverge across pages.
 */

export type OiFilterBuildUp = 'ALL' | 'LONG_BUILD' | 'SHORT_BUILD' | 'SHORT_COVER' | 'LONG_UNWIND' | 'NEUTRAL' | 'INSUFFICIENT';
export type OiSortKey = 'oi_desc' | 'oi_asc' | 'price_desc' | 'price_asc' | 'strength_desc' | 'symbol_asc';

export interface OiFilterCriteria {
  search: string;
  sector: string; // 'all' or sector id
  buildUp: OiFilterBuildUp;
  minAbsPricePct: number;
  minAbsOiPct: number;
}

export interface OiBreadthSummary {
  total: number;
  longBuild: number;
  shortBuild: number;
  shortCover: number;
  longUnwind: number;
  neutral: number;
  insufficient: number;
}

export function classifyOiRow(stock: FlowStock): Exclude<OiFilterBuildUp, 'ALL'> {
  if (stock.futures !== 'read' || stock.buildUp == null || stock.oiChangePct == null) return 'INSUFFICIENT';
  return stock.buildUp;
}

export function summarizeOiBreadth(stocks: readonly FlowStock[]): OiBreadthSummary {
  const out: OiBreadthSummary = { total: stocks.length, longBuild: 0, shortBuild: 0, shortCover: 0, longUnwind: 0, neutral: 0, insufficient: 0 };
  for (const s of stocks) {
    const cls = classifyOiRow(s);
    if (cls === 'LONG_BUILD') out.longBuild++;
    else if (cls === 'SHORT_BUILD') out.shortBuild++;
    else if (cls === 'SHORT_COVER') out.shortCover++;
    else if (cls === 'LONG_UNWIND') out.longUnwind++;
    else if (cls === 'NEUTRAL') out.neutral++;
    else out.insufficient++;
  }
  return out;
}

export function filterAndSortOiStocks(
  flow: MarketFlow,
  criteria: OiFilterCriteria,
  sortBy: OiSortKey,
): FlowStock[] {
  const q = criteria.search.trim().toUpperCase();
  const filtered = flow.stocks.filter(s => {
    if (q && !s.symbol.includes(q) && !s.name.toUpperCase().includes(q)) return false;
    if (criteria.sector !== 'all' && s.sector !== criteria.sector) return false;
    if (criteria.buildUp !== 'ALL' && classifyOiRow(s) !== criteria.buildUp) return false;
    if (criteria.minAbsPricePct > 0 && Math.abs(s.changePct ?? 0) < criteria.minAbsPricePct) return false;
    if (criteria.minAbsOiPct > 0 && Math.abs(s.oiChangePct ?? 0) < criteria.minAbsOiPct) return false;
    return true;
  });

  const sorted = [...filtered];
  if (sortBy === 'oi_desc') sorted.sort((a, b) => (b.oiChangePct ?? -Infinity) - (a.oiChangePct ?? -Infinity));
  else if (sortBy === 'oi_asc') sorted.sort((a, b) => (a.oiChangePct ?? Infinity) - (b.oiChangePct ?? Infinity));
  else if (sortBy === 'price_desc') sorted.sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity));
  else if (sortBy === 'price_asc') sorted.sort((a, b) => (a.changePct ?? Infinity) - (b.changePct ?? Infinity));
  else if (sortBy === 'strength_desc') sorted.sort((a, b) => (b.strength ?? -1) - (a.strength ?? -1));
  else sorted.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return sorted;
}

export function oiLeaders(stocks: readonly FlowStock[], limit = 8) {
  const withOi = stocks.filter(s => s.oiChangePct != null && Number.isFinite(s.oiChangePct));
  const withPrice = stocks.filter(s => s.changePct != null && Number.isFinite(s.changePct));
  return {
    oiGainers: [...withOi].sort((a, b) => b.oiChangePct! - a.oiChangePct!).slice(0, limit),
    oiLosers: [...withOi].sort((a, b) => a.oiChangePct! - b.oiChangePct!).slice(0, limit),
    priceGainers: [...withPrice].sort((a, b) => b.changePct! - a.changePct!).slice(0, limit),
    priceLosers: [...withPrice].sort((a, b) => a.changePct! - b.changePct!).slice(0, limit),
  };
}

export interface SectorOiStats {
  id: string;
  label: string;
  count: number;
  medianPricePct: number | null;
  medianOiPct: number | null;
  longBuild: number;
  shortBuild: number;
  shortCover: number;
  longUnwind: number;
  neutral: number;
  insufficient: number;
}

export function sectorOiBreakdown(flow: MarketFlow): SectorOiStats[] {
  const bySector = new Map<string, FlowStock[]>();
  for (const s of flow.stocks) {
    const arr = bySector.get(s.sector) ?? [];
    arr.push(s);
    bySector.set(s.sector, arr);
  }
  const med = (vals: number[]) => {
    if (!vals.length) return null;
    const s = [...vals].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  return flow.sectors.map(sec => {
    const list = bySector.get(sec.id) ?? [];
    const b = summarizeOiBreadth(list);
    return {
      id: sec.id,
      label: sec.label,
      count: list.length,
      medianPricePct: sec.changePct,
      medianOiPct: med(list.map(x => x.oiChangePct).filter((v): v is number => v != null)),
      longBuild: b.longBuild,
      shortBuild: b.shortBuild,
      shortCover: b.shortCover,
      longUnwind: b.longUnwind,
      neutral: b.neutral,
      insufficient: b.insufficient,
    };
  });
}

export function oiScannerToCsv(stocks: readonly FlowStock[]): string {
  const header = ['Symbol', 'Sector', 'Spot', 'FuturesPrice', 'PriceChgPct', 'FuturesOI', 'OIChgPct', 'BuildUp', 'Strength', 'PCR', 'Support', 'Resistance'].join(',');
  const n = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(d));
  const lines = stocks.map(s => [
    csvCell(s.symbol), csvCell(s.sectorLabel), n(s.spot), n(s.fut?.price ?? null), n(s.changePct),
    s.fut && Number.isFinite(s.fut.oi) ? Math.round(s.fut.oi) : '', n(s.oiChangePct), csvCell(classifyOiRow(s)),
    n(s.strength, 3), n(s.options.pcr), s.support?.strike ?? '', s.resistance?.strike ?? '',
  ].join(','));
  return [header, ...lines].join('\n');
}
