import { describe, expect, it } from 'vitest';
import type { ContractQuote, ContractSeries } from '@/domain/contractScanModel';
import {
  blackScholesGreeks,
  buildOptionChain,
  computeMaxPain,
  computePayoff,
  optionChainToCsv,
  RISK_FREE_RATE,
  solveImpliedVolatility,
} from '@/pages/option-chain/optionChainModel';

const DATE = '2026-10-30';
const AT = Date.parse(`${DATE}T12:00:00+05:30`);
const EXPIRY = '2026-11-26';

const q = (strike: number, side: 'CE' | 'PE', ltp: number, oi: number, prevOi: number | null, volume = 1000, iv: number | null = 15): ContractQuote => ({
  strike, side, ltp, prevClose: ltp * 0.9, oi, prevOi, volume, prevVolumeLots: null, avgPrice: ltp, iv,
  bid: ltp - 0.5, ask: ltp + 0.5, bidQty: 75, askQty: 75, dayHigh: ltp * 1.1, dayLow: ltp * 0.85, lastTradeAt: AT, delta: null,
});

describe('Phase 3: Option Chain Financial Validation', () => {
  it('computes Black-Scholes Greeks satisfying put-call parity and delta identity', () => {
    const spot = 25000;
    const strike = 25000;
    const years = 30 / 365;
    const vol = 0.16;
    const call = blackScholesGreeks(spot, strike, years, vol, 'CE', RISK_FREE_RATE)!;
    const put = blackScholesGreeks(spot, strike, years, vol, 'PE', RISK_FREE_RATE)!;
    expect(call.price - put.price).toBeCloseTo(spot - strike * Math.exp(-RISK_FREE_RATE * years), 6);
    expect(call.greeks.delta - put.greeks.delta).toBeCloseTo(1, 6);
    expect(call.greeks.gamma).toBeCloseTo(put.greeks.gamma, 8);
    expect(call.greeks.vega).toBeCloseTo(put.greeks.vega, 8);
    expect(call.greeks.theta).toBeLessThan(0);
    expect(call.greeks.rho).toBeGreaterThan(0);
    expect(put.greeks.rho).toBeLessThan(0);
  });

  it('recovers implied volatility cleanly and returns null below intrinsic', () => {
    const spot = 25000;
    const strike = 25200;
    const years = 20 / 365;
    const bs = blackScholesGreeks(spot, strike, years, 0.185, 'CE')!;
    const iv = solveImpliedVolatility(bs.price, spot, strike, years, 'CE')!;
    expect(iv).toBeCloseTo(18.5, 1);
    // Deep ITM call priced below intrinsic -> null (never fabricated)
    expect(solveImpliedVolatility(100, 25000, 24000, years, 'CE')).toBeNull();
  });

  it('computes Max Pain, PCR, Support/Resistance, and CSV export over complete chain', () => {
    const series: ContractSeries = {
      symbol: 'NIFTY', kind: 'index', expiry: EXPIRY, lot: 75, lotSource: 'catalogue',
      at: AT, spot: 25000, spotPrevClose: 24900, atm: 25000,
      quotes: [
        q(24800, 'CE', 260, 10_000, 9_000, 500),
        q(24800, 'PE', 40, 80_000, 70_000, 2000),
        q(24900, 'CE', 190, 20_000, 18_000, 800),
        q(24900, 'PE', 65, 120_000, 100_000, 3000),
        q(25000, 'CE', 125, 150_000, 130_000, 5000),
        q(25000, 'PE', 110, 140_000, 120_000, 4500),
        q(25100, 'CE', 70, 200_000, 150_000, 6000),
        q(25100, 'PE', 180, 30_000, 28_000, 900),
        q(25200, 'CE', 35, 180_000, 160_000, 4000),
        q(25200, 'PE', 255, 15_000, 15_000, 400),
      ],
    };

    const snap = buildOptionChain(series);
    expect(snap.summary.totalCallOi).toBe(560_000);
    expect(snap.summary.totalPutOi).toBe(385_000);
    expect(snap.summary.oiPcr).toBeCloseTo(385_000 / 560_000, 6);
    expect(snap.summary.volPcr).toBeCloseTo(10_800 / 16_300, 6);
    expect(snap.summary.resistance).toBe(25100);
    expect(snap.summary.support).toBe(25000);
    expect(snap.summary.atmStraddlePremium).toBe(235);
    expect(snap.summary.impliedMovePct).toBeCloseTo((235 / 25000) * 100, 4);
    expect(snap.summary.partial).toBe(false);

    // Manually verify Max Pain: check payout at 25000 vs neighbors
    const mp = computeMaxPain(snap.rows)!;
    const at25000 = mp.curve.find(p => p.strike === 25000)!.totalPayout;
    // At K=25000: Call payout = 10000*200 + 20000*100 = 4,000,000; Put payout = 30000*100 + 15000*200 = 6,000,000 => 10,000,000
    expect(at25000).toBe(10_000_000);
    expect(mp.strike).toBe(25000);

    const csv = optionChainToCsv(snap.rows, 'NIFTY', EXPIRY);
    expect(csv.split('\n')).toHaveLength(6);
    expect(csv).toContain('25000');
  });

  it('calculates exact multi-leg payoff, max profit/loss, and break-evens', () => {
    // Bull Call Spread: Buy 25000 CE @ 150, Sell 25200 CE @ 60, lot 75 => net debit = 90 * 75 = -6750
    // Max loss = -6750, Max profit = (200 - 90) * 75 = +8250, BEP = 25090
    const payoff = computePayoff([
      { id: '1', action: 'BUY', side: 'CE', strike: 25000, premium: 150, lots: 1 },
      { id: '2', action: 'SELL', side: 'CE', strike: 25200, premium: 60, lots: 1 },
    ], 25050, 75)!;

    expect(payoff.netPremium).toBe(-6750);
    expect(payoff.maxLoss).toBe(-6750);
    expect(payoff.maxProfit).toBe(8250);
    expect(payoff.breakEvens[0]).toBeCloseTo(25090, 1);
  });

  it('uses exact [0, infinity) boundaries for put payoffs, full break-evens, and safe CSV escaping', () => {
    // Deep-in-money Long Put BEP below visible lo = 20825: Buy 24500 PE @ 4500, lot 75 => BEP = 20000, maxProfit at S=0 = (24500-4500)*75 = 1,500,000
    const longPut = computePayoff([
      { id: '1', action: 'BUY', side: 'PE', strike: 24500, premium: 4500, lots: 1 },
    ], 24500, 75)!;
    expect(longPut.maxLoss).toBe(-4500 * 75);
    expect(longPut.maxProfit).toBe(20000 * 75);
    expect(longPut.breakEvens).toEqual([20000]);

    // Short Put max loss occurs at S = 0, not clipped at spot - pad
    const shortPut = computePayoff([
      { id: '1', action: 'SELL', side: 'PE', strike: 24500, premium: 100, lots: 1 },
    ], 24500, 75)!;
    expect(shortPut.maxProfit).toBe(100 * 75);
    expect(shortPut.maxLoss).toBe(-(24500 - 100) * 75);
    expect(shortPut.breakEvens).toEqual([24400]);

    // Formula-injection safety in optionChainToCsv
    const series: ContractSeries = {
      symbol: '=CMD("calc")', kind: 'stock', expiry: '+2026-11-26', lot: 1, lotSource: 'catalogue',
      at: AT, spot: 100, spotPrevClose: 100, atm: 100,
      quotes: [q(100, 'CE', 10, 1000, 900)],
    };
    const snap = buildOptionChain(series);
    const csv = optionChainToCsv(snap.rows, series.symbol, series.expiry);
    expect(csv.split('\n')[1].startsWith(`"'=CMD`)).toBe(true);
    expect(csv).toContain("'+2026-11-26");
  });
});
