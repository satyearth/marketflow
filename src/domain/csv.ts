/**
 * Formats a single CSV cell per RFC 4180 while neutralizing spreadsheet formula
 * injection (`=`, `+`, `-`, `@`, tab, CR) so untrusted/external ticker names
 * or sector labels cannot execute formulas when opened in Excel/Sheets.
 * Pure finite numbers stay unquoted numeric literals; numeric strings stay intact
 * while signed/formula-prefixed text is neutralized cleanly.
 */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null | undefined): string {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const safe = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}
