import { csvCell } from '@/utils/csv';
import type { ContractQuote, ContractSeries } from '../options-scanner/contractScanModel';

/**
 * Pure analytical engine for the Option Chain page (Phase 3).
 *
 * - Model-derived Greeks and implied volatility use European Black-Scholes
 *   (continuous risk-free rate r = 6.5%, dividend yield q = 0, ACT/365).
 * - Observed provider IV and Delta are preserved when supplied; model-derived
 *   values are explicitly tagged `greeksSource: 'model'` so users never confuse
 *   estimates with vendor-published exchange Greeks.
 * - All aggregate metrics (Total OI, PCR, Max Pain, Top OI levels, IV skew)
 *   are computed over the COMPLETE selected-expiry chain, never just visible
 *   filtered strikes.
 */

export const RISK_FREE_RATE = 0.065;
const MIN_TIME_YEARS = 1 / (365 * 24 * 60); // 1 minute floor before expiry settlement

export type Moneyness = 'ITM' | 'ATM' | 'OTM';
export type GreeksSource = 'vendor' | 'model' | 'unavailable';

export interface GreeksResult {
  delta: number;
  gamma: number;
  theta: number; // per calendar day
  vega: number;  // per 1% vol change
  rho: number;   // per 1% rate change
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26) and PDF. */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/** European Black-Scholes price & Greeks (ACT/365, continuous rate r, q = 0). */
export function blackScholesGreeks(
  spot: number,
  strike: number,
  years: number,
  volDecimal: number,
  side: 'CE' | 'PE',
  rate = RISK_FREE_RATE,
): { price: number; greeks: GreeksResult } | null {
  if (!(spot > 0 && strike > 0 && years > 0 && volDecimal > 0)) return null;
  if (!Number.isFinite(spot) || !Number.isFinite(strike) || !Number.isFinite(years) || !Number.isFinite(volDecimal)) return null;
  const t = Math.max(years, MIN_TIME_YEARS);
  const sqrtT = Math.sqrt(t);
  const volSqrtT = volDecimal * sqrtT;
  const d1 = (Math.log(spot / strike) + (rate + 0.5 * volDecimal * volDecimal) * t) / volSqrtT;
  const d2 = d1 - volSqrtT;
  const disc = strike * Math.exp(-rate * t);
  const pdf = normPdf(d1);

  const isCall = side === 'CE';
  const price = isCall
    ? spot * normCdf(d1) - disc * normCdf(d2)
    : disc * normCdf(-d2) - spot * normCdf(-d1);
  const delta = isCall ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdf / (spot * volSqrtT);
  const thetaAnnual = isCall
    ? -(spot * pdf * volDecimal) / (2 * sqrtT) - rate * disc * normCdf(d2)
    : -(spot * pdf * volDecimal) / (2 * sqrtT) + rate * disc * normCdf(-d2);
  const theta = thetaAnnual / 365;
  const vega = (spot * pdf * sqrtT) / 100;
  const rho = (isCall ? disc * t * normCdf(d2) : -disc * t * normCdf(-d2)) / 100;

  return { price: Math.max(0, price), greeks: { delta, gamma, theta, vega, rho } };
}

/** Solve implied volatility (%) from LTP via Newton-Raphson with bisection fallback. */
export function solveImpliedVolatility(
  ltp: number,
  spot: number,
  strike: number,
  years: number,
  side: 'CE' | 'PE',
  rate = RISK_FREE_RATE,
): number | null {
  if (!(ltp > 0 && spot > 0 && strike > 0 && years > 0)) return null;
  if (!Number.isFinite(ltp) || !Number.isFinite(spot) || !Number.isFinite(strike) || !Number.isFinite(years)) return null;
  const t = Math.max(years, MIN_TIME_YEARS);
  const disc = strike * Math.exp(-rate * t);
  const intrinsic = side === 'CE' ? Math.max(0, spot - disc) : Math.max(0, disc - spot);
  if (ltp <= intrinsic + 1e-4) return null;

  let lo = 0.005; // 0.5%
  let hi = 3.0;   // 300%
  let sigma = 0.2;
  for (let i = 0; i < 40; i++) {
    const res = blackScholesGreeks(spot, strike, t, sigma, side, rate);
    if (!res) return null;
    const diff = res.price - ltp;
    if (Math.abs(diff) < 1e-4) return Math.round(sigma * 10000) / 100;
    if (diff > 0) hi = sigma;
    else lo = sigma;
    const vegaRaw = res.greeks.vega * 100;
    const next = vegaRaw > 1e-6 ? sigma - diff / vegaRaw : (lo + hi) / 2;
    sigma = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  return Math.round(sigma * 10000) / 100;
}

export function timeToExpiryYears(expiry: string, atMs: number): number {
  const expiryMs = Date.parse(`${expiry}T15:30:00+05:30`);
  if (!Number.isFinite(expiryMs) || !Number.isFinite(atMs)) return 0;
  return Math.max(MIN_TIME_YEARS, (expiryMs - atMs) / (365 * 86_400_000));
}

export interface EnrichedLeg {
  ltp: number;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  oi: number;
  prevOi: number | null;
  oiChange: number | null;
  oiChangePct: number | null;
  volume: number;
  iv: number | null;
  ivSource: 'vendor' | 'model' | 'unavailable';
  bid: number;
  ask: number;
  bidQty: number;
  askQty: number;
  avgPrice: number;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  rho: number | null;
  greeksSource: GreeksSource;
  moneyness: Moneyness;
}

export interface OptionChainRow {
  strike: number;
  isAtm: boolean;
  call: EnrichedLeg | null;
  put: EnrichedLeg | null;
}

export interface MaxPainPoint {
  strike: number;
  totalPayout: number;
  callPayout: number;
  putPayout: number;
}

export interface OptionChainSummary {
  totalCallOi: number;
  totalPutOi: number;
  totalCallOiChange: number | null;
  totalPutOiChange: number | null;
  totalCallVolume: number;
  totalPutVolume: number;
  oiPcr: number | null;
  volPcr: number | null;
  highestCallOi: Array<{ strike: number; oi: number; oiChange: number | null }>;
  highestPutOi: Array<{ strike: number; oi: number; oiChange: number | null }>;
  highestCallOiAdd: { strike: number; oiChange: number } | null;
  highestPutOiAdd: { strike: number; oiChange: number } | null;
  highestOiReduction: { strike: number; side: 'CE' | 'PE'; oiChange: number } | null;
  maxPain: { strike: number; totalPayout: number; curve: MaxPainPoint[] } | null;
  support: number | null;
  resistance: number | null;
  atmStrike: number | null;
  atmStraddlePremium: number | null;
  impliedMovePct: number | null;
  meanCallIv: number | null;
  meanPutIv: number | null;
  ivSkew: number | null;
  partial: boolean;
}

export interface OptionChainSnapshot {
  symbol: string;
  kind: 'index' | 'stock';
  expiry: string;
  at: number;
  spot: number;
  spotPrevClose: number | null;
  lot: number;
  atmStrike: number | null;
  rows: OptionChainRow[];
  summary: OptionChainSummary;
}

function enrichLeg(
  q: ContractQuote,
  spot: number,
  atmStrike: number | null,
  years: number,
): EnrichedLeg {
  const isAtm = atmStrike !== null && q.strike === atmStrike;
  const moneyness: Moneyness = isAtm
    ? 'ATM'
    : q.side === 'CE'
      ? (q.strike < spot ? 'ITM' : 'OTM')
      : (q.strike > spot ? 'ITM' : 'OTM');

  const change = q.prevClose != null && q.prevClose > 0 ? q.ltp - q.prevClose : null;
  const changePct = change != null && q.prevClose != null && q.prevClose > 0 ? (change / q.prevClose) * 100 : null;
  const oiChange = q.prevOi != null ? q.oi - q.prevOi : null;
  const oiChangePct = oiChange != null && q.prevOi != null && q.prevOi > 0 ? (oiChange / q.prevOi) * 100 : null;

  let iv = q.iv != null && q.iv > 0 ? q.iv : null;
  let ivSource: EnrichedLeg['ivSource'] = iv != null ? 'vendor' : 'unavailable';
  if (iv == null && q.ltp > 0) {
    const solved = solveImpliedVolatility(q.ltp, spot, q.strike, years, q.side);
    if (solved != null) {
      iv = solved;
      ivSource = 'model';
    }
  }

  const bs = iv != null ? blackScholesGreeks(spot, q.strike, years, iv / 100, q.side) : null;
  const hasVendorDelta = q.delta != null && Number.isFinite(q.delta);
  const delta = hasVendorDelta ? q.delta : bs ? bs.greeks.delta : null;
  const greeksSource: GreeksSource = hasVendorDelta && ivSource === 'vendor' ? 'vendor' : bs ? 'model' : 'unavailable';

  return {
    ltp: q.ltp,
    prevClose: q.prevClose,
    change,
    changePct,
    oi: q.oi,
    prevOi: q.prevOi,
    oiChange,
    oiChangePct,
    volume: q.volume,
    iv,
    ivSource,
    bid: q.bid,
    ask: q.ask,
    bidQty: q.bidQty,
    askQty: q.askQty,
    avgPrice: q.avgPrice,
    delta,
    gamma: bs ? bs.greeks.gamma : null,
    theta: bs ? bs.greeks.theta : null,
    vega: bs ? bs.greeks.vega : null,
    rho: bs ? bs.greeks.rho : null,
    greeksSource,
    moneyness,
  };
}

/** Compute exact Max Pain over the full available chain. */
export function computeMaxPain(rows: readonly OptionChainRow[]): OptionChainSummary['maxPain'] {
  const active = rows.filter(r => (r.call?.oi ?? 0) > 0 || (r.put?.oi ?? 0) > 0);
  if (!active.length) return null;
  const curve: MaxPainPoint[] = [];
  let best: MaxPainPoint | null = null;
  for (const candidate of active) {
    const k = candidate.strike;
    let callPayout = 0;
    let putPayout = 0;
    for (const row of active) {
      if (row.call && row.call.oi > 0 && k > row.strike) callPayout += row.call.oi * (k - row.strike);
      if (row.put && row.put.oi > 0 && k < row.strike) putPayout += row.put.oi * (row.strike - k);
    }
    const point: MaxPainPoint = { strike: k, totalPayout: callPayout + putPayout, callPayout, putPayout };
    curve.push(point);
    if (!best || point.totalPayout < best.totalPayout) best = point;
  }
  return best ? { strike: best.strike, totalPayout: best.totalPayout, curve } : null;
}

export function buildOptionChain(series: ContractSeries): OptionChainSnapshot {
  const years = timeToExpiryYears(series.expiry, series.at);
  const allQuotes = [...series.quotes, ...(series.idle ?? [])].filter(
    q => Number.isFinite(q.strike) && q.strike > 0 && Number.isFinite(q.ltp) && Number.isFinite(q.oi) && q.oi >= 0,
  );
  const strikeSet = new Set<number>(series.ladder ?? []);
  for (const q of allQuotes) strikeSet.add(q.strike);
  const strikes = [...strikeSet].filter(k => Number.isFinite(k) && k > 0).sort((a, b) => a - b);

  const atmStrike = series.atm ?? (strikes.length
    ? strikes.reduce((best, k) => (Math.abs(k - series.spot) < Math.abs(best - series.spot) ? k : best))
    : null);

  const byStrike = new Map<number, { call?: ContractQuote; put?: ContractQuote }>();
  for (const q of allQuotes) {
    const pair = byStrike.get(q.strike) ?? {};
    if (q.side === 'CE') pair.call = q;
    else pair.put = q;
    byStrike.set(q.strike, pair);
  }

  const rows: OptionChainRow[] = strikes.map(strike => {
    const pair = byStrike.get(strike);
    return {
      strike,
      isAtm: atmStrike !== null && strike === atmStrike,
      call: pair?.call ? enrichLeg(pair.call, series.spot, atmStrike, years) : null,
      put: pair?.put ? enrichLeg(pair.put, series.spot, atmStrike, years) : null,
    };
  });

  // Aggregates computed strictly over COMPLETE selected-expiry chain
  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallOiChange: number | null = null;
  let totalPutOiChange: number | null = null;
  let totalCallVolume = 0;
  let totalPutVolume = 0;
  const callIvVals: number[] = [];
  const putIvVals: number[] = [];

  let highestCallOiAdd: { strike: number; oiChange: number } | null = null;
  let highestPutOiAdd: { strike: number; oiChange: number } | null = null;
  let highestOiReduction: { strike: number; side: 'CE' | 'PE'; oiChange: number } | null = null;

  for (const r of rows) {
    if (r.call) {
      totalCallOi += r.call.oi;
      totalCallVolume += r.call.volume;
      if (r.call.iv != null && r.call.iv > 0) callIvVals.push(r.call.iv);
      if (r.call.oiChange != null) {
        totalCallOiChange = (totalCallOiChange ?? 0) + r.call.oiChange;
        if (r.call.oiChange > 0 && (!highestCallOiAdd || r.call.oiChange > highestCallOiAdd.oiChange)) {
          highestCallOiAdd = { strike: r.strike, oiChange: r.call.oiChange };
        }
        if (r.call.oiChange < 0 && (!highestOiReduction || r.call.oiChange < highestOiReduction.oiChange)) {
          highestOiReduction = { strike: r.strike, side: 'CE', oiChange: r.call.oiChange };
        }
      }
    }
    if (r.put) {
      totalPutOi += r.put.oi;
      totalPutVolume += r.put.volume;
      if (r.put.iv != null && r.put.iv > 0) putIvVals.push(r.put.iv);
      if (r.put.oiChange != null) {
        totalPutOiChange = (totalPutOiChange ?? 0) + r.put.oiChange;
        if (r.put.oiChange > 0 && (!highestPutOiAdd || r.put.oiChange > highestPutOiAdd.oiChange)) {
          highestPutOiAdd = { strike: r.strike, oiChange: r.put.oiChange };
        }
        if (r.put.oiChange < 0 && (!highestOiReduction || r.put.oiChange < highestOiReduction.oiChange)) {
          highestOiReduction = { strike: r.strike, side: 'PE', oiChange: r.put.oiChange };
        }
      }
    }
  }

  const highestCallOi = rows
    .filter(r => r.call && r.call.oi > 0)
    .map(r => ({ strike: r.strike, oi: r.call!.oi, oiChange: r.call!.oiChange }))
    .sort((a, b) => b.oi - a.oi)
    .slice(0, 3);

  const highestPutOi = rows
    .filter(r => r.put && r.put.oi > 0)
    .map(r => ({ strike: r.strike, oi: r.put!.oi, oiChange: r.put!.oiChange }))
    .sort((a, b) => b.oi - a.oi)
    .slice(0, 3);

  const resistance = rows
    .filter(r => r.call && r.call.oi > 0 && r.strike >= series.spot)
    .sort((a, b) => b.call!.oi - a.call!.oi)[0]?.strike ?? null;
  const support = rows
    .filter(r => r.put && r.put.oi > 0 && r.strike <= series.spot)
    .sort((a, b) => b.put!.oi - a.put!.oi)[0]?.strike ?? null;

  const atmRow = atmStrike != null ? rows.find(r => r.strike === atmStrike) : null;
  const atmStraddlePremium = atmRow?.call && atmRow?.put && atmRow.call.ltp > 0 && atmRow.put.ltp > 0
    ? Math.round((atmRow.call.ltp + atmRow.put.ltp) * 100) / 100
    : null;
  const impliedMovePct = atmStraddlePremium != null && series.spot > 0
    ? (atmStraddlePremium / series.spot) * 100
    : null;

  const avg = (arr: number[]) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
  const meanCallIv = avg(callIvVals);
  const meanPutIv = avg(putIvVals);
  const ivSkew = meanCallIv != null && meanPutIv != null ? meanPutIv - meanCallIv : null;
  const partial = rows.length < 5 || (totalCallOi === 0 && totalPutOi === 0);

  return {
    symbol: series.symbol,
    kind: series.kind,
    expiry: series.expiry,
    at: series.at,
    spot: series.spot,
    spotPrevClose: series.spotPrevClose,
    lot: series.lot,
    atmStrike,
    rows,
    summary: {
      totalCallOi,
      totalPutOi,
      totalCallOiChange,
      totalPutOiChange,
      totalCallVolume,
      totalPutVolume,
      oiPcr: totalCallOi > 0 ? totalPutOi / totalCallOi : null,
      volPcr: totalCallVolume > 0 ? totalPutVolume / totalCallVolume : null,
      highestCallOi,
      highestPutOi,
      highestCallOiAdd,
      highestPutOiAdd,
      highestOiReduction,
      maxPain: computeMaxPain(rows),
      support,
      resistance,
      atmStrike,
      atmStraddlePremium,
      impliedMovePct,
      meanCallIv,
      meanPutIv,
      ivSkew,
      partial,
    },
  };
}

// ── Payoff Calculator ────────────────────────────────────────────────────────

export interface StrategyLeg {
  id: string;
  action: 'BUY' | 'SELL';
  side: 'CE' | 'PE';
  strike: number;
  premium: number;
  lots: number;
}

export interface PayoffAnalysis {
  points: Array<{ spot: number; pnl: number }>;
  maxProfit: number | 'Unlimited';
  maxLoss: number | 'Unlimited';
  breakEvens: number[];
  netPremium: number; // positive = net credit, negative = net debit
}

export function computePayoff(legs: readonly StrategyLeg[], spot: number, lotSize: number): PayoffAnalysis | null {
  if (!legs.length || !(spot > 0) || !(lotSize > 0)) return null;
  const validLegs = legs.every(l =>
    Number.isFinite(l.strike) && l.strike > 0
    && Number.isFinite(l.premium) && l.premium >= 0
    && Number.isFinite(l.lots) && l.lots >= 1,
  );
  if (!validLegs) return null;
  const strikes = legs.map(l => l.strike);
  const minK = Math.min(spot, ...strikes);
  const maxK = Math.max(spot, ...strikes);
  const pad = Math.max(spot * 0.15, (maxK - minK) * 0.4, 50);
  const lo = Math.max(1, Math.floor(minK - pad));
  const hi = Math.ceil(maxK + pad);
  const steps = 80;

  const pnlAt = (s: number) => {
    let total = 0;
    for (const leg of legs) {
      const qty = leg.lots * lotSize;
      const intrinsic = leg.side === 'CE' ? Math.max(0, s - leg.strike) : Math.max(0, leg.strike - s);
      const perUnit = leg.action === 'BUY' ? intrinsic - leg.premium : leg.premium - intrinsic;
      total += perUnit * qty;
    }
    return Math.round(total * 100) / 100;
  };

  // Sample visible chart grid [lo, hi] + exact leg strikes for sharp vertices
  const xs = new Set<number>();
  for (let i = 0; i <= steps; i++) xs.add(Math.round((lo + ((hi - lo) * i) / steps) * 100) / 100);
  for (const k of strikes) xs.add(k);
  const sortedX = [...xs].sort((a, b) => a - b);
  const points = sortedX.map(s => ({ spot: s, pnl: pnlAt(s) }));

  // Analytical piecewise-linear vertices over [0, infinity):
  // Every kink of an option expiry payoff occurs only at 0 or a leg strike,
  // and tail behavior beyond maxStrike is governed by net call slope (`slopeUp`).
  const uniqueStrikes = [...new Set(strikes)].sort((a, b) => a - b);
  const farRight = (uniqueStrikes.at(-1) ?? spot) + Math.max(spot, 1000);
  const analyticalSpots = [0, ...uniqueStrikes, farRight];
  const analyticalPnls = analyticalSpots.map(pnlAt);
  const slopeUp = legs.reduce((acc, leg) => (leg.side === 'CE' ? acc + (leg.action === 'BUY' ? 1 : -1) * leg.lots * lotSize : acc), 0);
  const maxProfit = slopeUp > 0 ? 'Unlimited' : Math.max(...analyticalPnls);
  const maxLoss = slopeUp < 0 ? 'Unlimited' : Math.min(...analyticalPnls);

  // Exact linear interpolation across every piecewise segment in [0, infinity)
  const breakEvens: number[] = [];
  for (let i = 0; i < analyticalSpots.length; i++) {
    const sA = analyticalSpots[i];
    const pA = analyticalPnls[i];
    if (pA === 0) breakEvens.push(Math.round(sA * 100) / 100);
    if (i + 1 >= analyticalSpots.length) break;
    const sB = analyticalSpots[i + 1];
    const pB = analyticalPnls[i + 1];
    if ((pA < 0 && pB > 0) || (pA > 0 && pB < 0)) {
      const t = Math.abs(pA) / (Math.abs(pA) + Math.abs(pB));
      breakEvens.push(Math.round((sA + t * (sB - sA)) * 100) / 100);
    }
  }

  const netPremium = legs.reduce((sum, l) => sum + (l.action === 'SELL' ? 1 : -1) * l.premium * l.lots * lotSize, 0);
  return { points, maxProfit, maxLoss, breakEvens: [...new Set(breakEvens)].sort((a, b) => a - b), netPremium };
}

export function optionChainToCsv(rows: readonly OptionChainRow[], symbol: string, expiry: string): string {
  const header = [
    'Symbol', 'Expiry', 'Strike',
    'CE_OI', 'CE_ChgOI', 'CE_Vol', 'CE_IV', 'CE_LTP', 'CE_ChgPct', 'CE_Delta', 'CE_Gamma', 'CE_Theta', 'CE_Vega', 'CE_Bid', 'CE_Ask',
    'PE_Bid', 'PE_Ask', 'PE_LTP', 'PE_ChgPct', 'PE_IV', 'PE_Vol', 'PE_ChgOI', 'PE_OI', 'PE_Delta', 'PE_Gamma', 'PE_Theta', 'PE_Vega',
  ].join(',');
  const n = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(d));
  const i = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '' : String(Math.round(v)));
  const symCell = csvCell(symbol);
  const expCell = csvCell(expiry);
  const lines = rows.map(r => [
    symCell, expCell, r.strike,
    i(r.call?.oi), i(r.call?.oiChange), i(r.call?.volume), n(r.call?.iv), n(r.call?.ltp), n(r.call?.changePct), n(r.call?.delta, 4), n(r.call?.gamma, 6), n(r.call?.theta), n(r.call?.vega), n(r.call?.bid), n(r.call?.ask),
    n(r.put?.bid), n(r.put?.ask), n(r.put?.ltp), n(r.put?.changePct), n(r.put?.iv), i(r.put?.volume), i(r.put?.oiChange), i(r.put?.oi), n(r.put?.delta, 4), n(r.put?.gamma, 6), n(r.put?.theta), n(r.put?.vega),
  ].join(','));
  return [header, ...lines].join('\n');
}
