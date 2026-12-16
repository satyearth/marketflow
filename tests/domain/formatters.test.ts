import { describe, expect, it } from 'vitest';
import { fmtInrPrice, fmtLevel, fmtOiUnit, fmtQuote, fmtSignedDiff, fmtSignedPct } from '@/domain/formatters';

describe('formatters', () => {
  it('distinguishes index points from equity INR quotes consistently', () => {
    expect(fmtQuote(26576.03, 'index')).toBe('26,576.03 pts');
    expect(fmtQuote(1400.5, 'stock')).toBe('₹1,400.50');
    expect(fmtQuote(null, 'index')).toBe('—');
    expect(fmtInrPrice(-0)).toBe('0.00');
  });

  it('suppresses negative-zero percentages and uses typographic minus', () => {
    expect(fmtSignedPct(-0.001, 2)).toBe('0.00%');
    expect(fmtSignedPct(-0.02, 1)).toBe('0.0%');
    expect(fmtSignedPct(0, 2)).toBe('0.00%');
    expect(fmtSignedPct(1.25, 2)).toBe('+1.25%');
    expect(fmtSignedPct(-1.25, 2)).toBe('−1.25%');
    expect(fmtSignedPct(undefined, 2)).toBe('—');
  });

  it('formats signed diffs, levels, and OI units cleanly', () => {
    expect(fmtSignedDiff(12.5, 'stock')).toBe('+₹12.50');
    expect(fmtSignedDiff(-18.25, 'index')).toBe('−18.25 pts');
    expect(fmtSignedDiff(-0.001, 'stock')).toBe('₹0.00');
    expect(fmtLevel(52.5)).toBe('52.5');
    expect(fmtOiUnit(1_500_000, 'lakh')).toBe('15.00L');
    expect(fmtOiUnit(1_500_000, 'compact')).toBe('1.50M');
  });
});
