import { describe, expect, it } from 'vitest';
import { buildOptionChain } from '@/pages/option-chain/optionChainModel';
import { normaliseChain, normaliseFutures } from '../../server/providers/http.mjs';
import { encodeSeries } from '../../server/marketFile.mjs';
import { parseMarketFile } from '@/domain/contractScanModel';
import { combineMonths } from '@/domain/futuresModel';

describe('partial market data', () => {
  it('preserves missing quotes through HTTP, compact encoding, parsing and analytics', () => {
    const t = Date.parse('2026-12-18T10:00:00+05:30');
    const raw = normaliseChain({ spot: 100, strikes: [
      { strike: 100, call: { oi: 20, ltp: 3 }, put: { volume: 10, iv: 18 } },
    ] }, '2026-12-29');
    const series = encodeSeries({ symbol: 'TEST', lot: 5, kind: 'stock' }, raw, t);
    const parsed = parseMarketFile({ schema: 1, t, date: '2026-12-18', series: [series] })!;
    const snap = buildOptionChain(parsed.series[0]);
    expect(snap.rows[0].call).toMatchObject({ ltp: 3, oi: 20, volume: null, bid: null });
    expect(snap.rows[0].put).toMatchObject({ volume: 10, ltp: null, oi: null });
    expect(snap.summary).toMatchObject({ partial: true, oiPcr: null, volPcr: null, atmStraddlePremium: null, maxPain: null });
  });

  it('rejects absent OI, malformed timestamps and incomplete multi-month baselines', () => {
    const at = 1793936700;
    const [m] = normaliseFutures([{ date: '2026-12-29', candles: [[at, 100], [at, 1, 105, 98, 100, 500], [-1, 100, 5], [at, 100, 0]] }]);
    expect(m.candles).toEqual([{ at: at * 1000, close: 100, oi: 0 }]);
    const combined = combineMonths('TEST', [{ ...m, prevOi: 100 }, { ...m, date: '2027-01-28', prevOi: null }]);
    expect(combined?.prevOi).toBeNull();
  });
});
