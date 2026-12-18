import { describe, expect, it } from 'vitest';
import { blackScholesGreeks, computePayoff, solveImpliedVolatility, timeToExpiryYears } from '@/pages/option-chain/optionChainModel';

describe('independent pricing references and boundary cases', () => {
  it('matches the one-year ATM European reference (5% continuous rate, no dividends)', () => {
    const call = blackScholesGreeks(100, 100, 1, 0.2, 'CE', 0.05)!;
    const put = blackScholesGreeks(100, 100, 1, 0.2, 'PE', 0.05)!;
    expect(call.price).toBeCloseTo(10.450584, 4);
    expect(put.price).toBeCloseTo(5.573526, 4);
    expect(call.greeks.delta).toBeCloseTo(0.636831, 5);
    expect(put.greeks.delta).toBeCloseTo(-0.363169, 5);
    expect(call.greeks.gamma).toBeCloseTo(0.018762, 5);
    expect(call.greeks.vega).toBeCloseTo(0.37524, 5);
    expect(call.greeks.theta).toBeCloseTo(-6.414028 / 365, 6);
    expect(put.greeks.theta).toBeCloseTo(-1.65788 / 365, 6);
    expect(call.greeks.rho).toBeCloseTo(0.532325, 5);
    expect(put.greeks.rho).toBeCloseTo(-0.418905, 5);
    expect(solveImpliedVolatility(10.450584, 100, 100, 1, 'CE', 0.05)).toBe(20);
    expect(solveImpliedVolatility(150, 100, 100, 1, 'CE')).toBeNull();
    expect(blackScholesGreeks(100, 100, 1, 0.2, 'CE', NaN)).toBeNull();
  });

  it('uses the session close in IST and does not price settled or invalid expiries', () => {
    const close = Date.parse('2026-12-29T15:40:00+05:30');
    expect(timeToExpiryYears('2026-12-29', close - 600000)).toBeCloseTo(10 / (365 * 1440), 10);
    expect(timeToExpiryYears('2026-12-29', close)).toBe(0);
    expect(timeToExpiryYears('2026-12-29', NaN)).toBe(0);
    expect(timeToExpiryYears('2027-02-30', close)).toBe(0);
  });

  it('finds fractional and distant break-evens without inventing a far endpoint', () => {
    const leg = { id: 'synthetic', side: 'CE', action: 'BUY', strike: 100.125, premium: 2000, lots: 2 } as const;
    expect(computePayoff([leg], 100, 5)?.breakEvens).toEqual([2100.125]);
    expect(computePayoff([{ ...leg, premium: 0.0125 }], 100, 5)?.breakEvens).toEqual([100.1375]);
    expect(computePayoff([{ ...leg, lots: 1.5 }], 100, 5)).toBeNull();
    expect(computePayoff([leg], Infinity, 5)).toBeNull();
  });
});
