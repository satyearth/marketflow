/**
 * formatters.ts
 * Centralized formatting functions to ensure consistency across all UI components.
 */

/**
 * Mantissa of |value| in `unit`, rounded to `decimals` places on an
 * integer-shifted scale. Dividing by the unit FIRST and calling toFixed
 * rounds the binary double, not the decimal value — 555000/1e5 is the
 * double 5.5499…, which toFixed(1) prints as '5.5' where every decimal
 * rounding convention gives 5.6. Shifting so the midpoint is exact
 * (555000/1e4 = 55.5) makes Math.round see the true decimal midpoint.
 */
function unitMantissa(abs: number, unit: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(abs / (unit / f)) / f;
}

/*
 * One formatter per option set, built once. `toLocaleString` with options
 * builds a fresh Intl.NumberFormat on every call; the heatmap labels hundreds
 * of tiles a render through these, and `fmtPrice` alone was ~230 ms of a
 * throttled phone's first load (10 Oct 2026). Same locale and options, so the
 * output is identical.
 */
const PLAIN_FORMATS = new Map<number, Intl.NumberFormat>();
function plainFormat(maximumFractionDigits: number): Intl.NumberFormat {
  let format = PLAIN_FORMATS.get(maximumFractionDigits);
  if (!format) {
    format = new Intl.NumberFormat('en-IN', { maximumFractionDigits, useGrouping: false });
    PLAIN_FORMATS.set(maximumFractionDigits, format);
  }
  return format;
}
const PRICE_FORMAT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
const INR_PRICE_FORMAT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true });

/**
 * Format spot/index prices with Indian comma grouping (e.g. 26,576.03) for cards and summaries.
 */
export function fmtInrPrice(price: number | undefined | null): string {
  if (price === undefined || price === null || !Number.isFinite(price)) return '—';
  return INR_PRICE_FORMAT.format(Object.is(price, -0) ? 0 : price);
}

/**
 * Standardized instrument quote formatter:
 * - Index derivatives render in index points (`26,576.03 pts`, no currency sign).
 * - Equity stock derivatives render in Indian Rupees (`₹1,400.00`).
 */
export function fmtQuote(
  value: number | undefined | null,
  kind: 'index' | 'stock' = 'stock',
): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '—';
  const formatted = fmtInrPrice(value);
  return kind === 'index' ? `${formatted} pts` : `₹${formatted}`;
}

/**
 * Standardized signed percentage change (`+1.25%`, `−0.40%`, `0.00%`).
 * Suppresses negative-zero (`-0.00%`) and signed-zero artifacts using the rounded
 * decimal mantissa and Unicode minus (`−`).
 */
export function fmtSignedPct(
  value: number | undefined | null,
  digits = 2,
): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '—';
  const d = Math.max(0, Math.min(4, digits));
  const rounded = Number(Math.abs(value).toFixed(d));
  if (rounded === 0) return `${(0).toFixed(d)}%`;
  const effectiveDigits = rounded >= 100 && d > 0 ? 0 : d;
  const txt = Math.abs(value).toFixed(effectiveDigits);
  return `${value > 0 ? '+' : '−'}${txt}%`;
}

/**
 * Signed point/Rupee basis or change formatter (`+₹12.50`, `−8.40 pts`, `0.00`).
 */
export function fmtSignedDiff(
  value: number | undefined | null,
  kind: 'index' | 'stock' = 'stock',
): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '—';
  const rounded = Number(Math.abs(value).toFixed(2));
  if (rounded === 0) return kind === 'index' ? '0.00 pts' : '₹0.00';
  const sign = value > 0 ? '+' : '−';
  const body = PRICE_FORMAT.format(Math.abs(value));
  return kind === 'index' ? `${sign}${body} pts` : `${sign}₹${body}`;
}

/**
 * Open-interest display formatter: supports both Indian (`L`/`Cr`) and Compact (`K`/`M`/`B`) preference.
 */
export function fmtOiUnit(num: number | undefined | null, unit: 'lakh' | 'compact' = 'lakh'): string {
  if (unit !== 'compact') return fmtOiLakh(num);
  if (num === undefined || num === null || !Number.isFinite(num)) return '—';
  if (num === 0) return '0';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}K`;
  return `${sign}${Math.round(abs)}`;
}

/**
 * Open-interest display formatter: LAKH to TWO decimals (11,440,975 →
 * '114.41L' below a crore — the benchmark's 2dp lakh precision), promoting
 * to CRORE at 1e7 ('3.94Cr') — a deliberate user decision, 2026-08-18:
 * magnitude-aware units above 1Cr, benchmark-precision lakh below. Below one
 * lakh the K tier applies. Same round-then-choose-unit rule as fmtNum, so
 * 99.997L prints as 1.00Cr, never '100.00L'.
 */
export function fmtOiLakh(num: number | undefined | null): string {
  if (num === undefined || num === null || !Number.isFinite(num)) return '—';
  if (num === 0) return '0';

  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (abs >= 1_000) {
    if (abs < 100_000) {
      const k = unitMantissa(abs, 1_000, 1);
      if (k < 100) return sign + k.toFixed(1) + 'K';
    }
    if (abs < 10_000_000) {
      const l = unitMantissa(abs, 100_000, 2);
      if (l < 100) return sign + l.toFixed(2) + 'L';
    }
    return sign + unitMantissa(abs, 10_000_000, 2).toFixed(2) + 'Cr';
  }
  return sign + String(Math.round(abs));
}

/**
 * Format spot prices, strike prices, and option premiums (LTP) with 2 decimal
 * places. No digit grouping — values never carry commas (UX, 05 Aug).
 */
export function fmtPrice(price: number | undefined | null): string {
  if (price === undefined || price === null || !Number.isFinite(price)) return '—';
  return PRICE_FORMAT.format(Object.is(price, -0) ? 0 : price);
}

/**
 * A market LEVEL (strike price, spot level, Max Pain, or point distance)
 * without digit grouping or unit compaction.
 *
 * Preserves fractional strikes accurately (e.g. 52.5, 57.5, 105.05) while
 * formatting whole strikes without unnecessary trailing decimals (e.g. 24150).
 */
export function fmtLevel(level: number | undefined | null): string {
  if (level === undefined || level === null || !Number.isFinite(level)) return '—';
  return plainFormat(4).format(level);
}


/**
 * Implied volatility — always TWO decimals, always with the unit, and always
 * with a stable trailing zero: `9.15%`, `14.00%`.
 *
 * A dedicated formatter rather than `fmtNum(iv, 2)` for two reasons.
 *
 * First, `fmtNum` sets `maximumFractionDigits` without a minimum, so it drops
 * trailing zeros: `fmtNum(14, 1)` is `'14'` and `fmtNum(14.25, 1)` is `'14.3'`.
 * A column formatted that way visibly jumps width and decimal count between
 * ticks. Every 1dp IV readout in the Straddle workspace inherited that.
 *
 * Second, 2dp is what the rest of the app already prints — the chain's per-leg
 * IV column, its Average IV column, the strike panel and the chain outlook are
 * all 2dp — and it is what the vendor web app shows. One precision, everywhere.
 *
 * Non-positive and non-finite input renders the em-dash, never `0.00%`: a
 * fabricated zero is indistinguishable from a measured one, and IV is never
 * legitimately zero. Surfaces that can say WHY it is missing should print that
 * sentence instead of this dash.
 */
export function fmtIv(iv: number | undefined | null): string {
  if (iv === undefined || iv === null || !Number.isFinite(iv) || iv <= 0) return '—';
  return `${iv.toFixed(2)}%`;
}

/**
 * A CHANGE in implied volatility, in vol points, explicitly signed.
 *
 * Separate from `fmtIv` because the two are governed by different rules: an IV
 * level is always neutral ink (design contract §4), while an IV change is one
 * of the five things permitted to carry direction colour. Keeping them apart in
 * the formatter makes that distinction hard to get wrong at the call site.
 *
 * The sign is text, never an arrow glyph, and a negative uses the true minus
 * U+2212 rather than a hyphen. `0.00` prints unsigned — a rounded-away move is
 * not a direction.
 */
export function fmtIvChange(delta: number | undefined | null): string {
  if (delta === undefined || delta === null || !Number.isFinite(delta)) return '—';
  const digits = Math.abs(delta).toFixed(2);
  if (Number(digits) === 0) return `${digits} pts`;
  return `${delta < 0 ? '−' : '+'}${digits} pts`;
}
