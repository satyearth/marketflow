import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { loadUnderlyingLogos, resetLogoRegistryForTests, resolveLogoUrl } from '@/services/underlyingLogos';
import { SymbolMark, symbolMonogram } from '@/components/ui/SymbolMark';

beforeEach(() => {
  // Prevent component tests without an explicit mock from issuing unmocked manifest fetches or retry timers.
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({}))));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetLogoRegistryForTests();
});

describe('symbolMonogram', () => {
  it('curates the index series, whose initials alone would collide', () => {
    expect(symbolMonogram('NIFTY')).toBe('NF');
    expect(symbolMonogram('BANKNIFTY')).toBe('BN');
    expect(symbolMonogram('FINNIFTY')).toBe('FN');
    expect(symbolMonogram('NIFTYNXT50')).toBe('N5');
    expect(symbolMonogram('SENSEX')).toBe('SX');
    expect(symbolMonogram('SENSEX50')).toBe('S5');
  });
  it('derives a stock mark from the symbol itself, case and punctuation aside', () => {
    expect(symbolMonogram('RELIANCE')).toBe('RE');
    expect(symbolMonogram('tcs')).toBe('TC');
    expect(symbolMonogram('M&M')).toBe('MM');
    expect(symbolMonogram('360ONE')).toBe('36');
  });
  it('never renders an empty mark', () => {
    expect(symbolMonogram('')).toBe('—');
    expect(symbolMonogram('!!')).toBe('—');
  });
});

describe('SymbolMark', () => {
  it('names the instrument for a screen reader and separates index from stock', () => {
    const { rerender, container } = render(<SymbolMark symbol="NIFTY" kind="index" />);
    expect(screen.getByRole('img', { name: 'NIFTY' })).toBeVisible();
    expect(container.querySelector('.ui-symbol-mark')).toHaveClass('is-index');
    expect(screen.getByRole('img', { name: 'NIFTY' })).toHaveTextContent('NF');

    rerender(<SymbolMark symbol="RELIANCE" kind="stock" />);
    expect(container.querySelector('.ui-symbol-mark')).toHaveClass('is-stock');
  });
  it('keeps the monogram behind supplied artwork as its fallback', () => {
    const { container } = render(<SymbolMark symbol="TCS" src="/brand/tcs.svg" />);
    expect(container.querySelector('.ui-symbol-mark__art')).toHaveAttribute('src', '/brand/tcs.svg');
    expect(container.querySelector('.ui-symbol-mark__text')).toHaveTextContent('TC');
  });

  it('keeps the monogram showing until the artwork has loaded, and after it fails', async () => {
    const { container } = render(<SymbolMark symbol="TCS" src="/brand/tcs.svg" />);
    await act(async () => {});
    const mark = container.querySelector('.ui-symbol-mark');
    expect(mark).not.toHaveClass('has-art');
    fireEvent.load(container.querySelector('.ui-symbol-mark__art')!);
    expect(mark).toHaveClass('has-art');
    fireEvent.error(container.querySelector('.ui-symbol-mark__art')!);
    expect(mark).not.toHaveClass('has-art');
    expect(container.querySelector('.ui-symbol-mark__text')).toHaveTextContent('TC');
  });

  it('applies table (24px), card (28px), and detail (40px) variant dimensions consistently', () => {
    const { container, rerender } = render(<SymbolMark symbol="INFY" variant="table" />);
    expect(container.querySelector('.ui-symbol-mark')).toHaveStyle({ '--mark-size': '24px' });

    rerender(<SymbolMark symbol="INFY" variant="card" />);
    expect(container.querySelector('.ui-symbol-mark')).toHaveStyle({ '--mark-size': '28px' });

    rerender(<SymbolMark symbol="INFY" variant="detail" />);
    expect(container.querySelector('.ui-symbol-mark')).toHaveStyle({ '--mark-size': '40px' });
  });

  it('reveals an already decoded image on mount without a second load event', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(80);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(24);
    const { container } = render(<SymbolMark symbol="TCS" src="/brand/tcs.svg" />);
    expect(container.firstChild).toHaveClass('has-art', 'is-wide');
  });

  it('drops old artwork immediately when a selector changes instruments', () => {
    const { container, rerender } = render(<SymbolMark symbol="NSE:ABC" src="/nse.svg" />);
    const first = container.querySelector('img')!;
    fireEvent.load(first);
    expect(container.firstChild).toHaveClass('has-art');
    rerender(<SymbolMark symbol="BSE:ABC" src="/bse.svg" />);
    expect(container.firstChild).not.toHaveClass('has-art');
    expect(container.firstChild).toHaveTextContent('AB');
    fireEvent.load(first);
    expect(container.firstChild).not.toHaveClass('has-art');
    fireEvent.load(container.querySelector('img')!);
    expect(container.firstChild).toHaveClass('has-art');
  });

  it('shares one manifest retry and separates qualified symbols and kinds', async () => {
    vi.useFakeTimers();
    const request = vi.fn().mockRejectedValueOnce(new Error('interrupted'))
      .mockImplementation(() => Promise.resolve(Response.json({ TCS: { kind: 'stock', file: 'TCS.svg' } })));
    vi.stubGlobal('fetch', request);
    const first = loadUnderlyingLogos();
    expect(loadUnderlyingLogos()).toBe(first);
    await vi.advanceTimersByTimeAsync(250);
    await first;
    expect(request).toHaveBeenCalledTimes(2);
    expect(resolveLogoUrl({ symbol: 'nse:tcs-eq' })).toBe('/brand/underlyings/TCS.svg');
    expect(resolveLogoUrl({ symbol: 'BSE:TCS' })).toContain('symbol=TCS&kind=stock&fallback=monogram&exch=BSE');
    expect(resolveLogoUrl({ symbol: 'BSE:TCS', exch: 'NSE' })).toBeNull();
    expect(resolveLogoUrl({ symbol: 'TCS', kind: 'index' })).toContain('kind=index');
  });

  it('uses the server during manifest outages and restores direct assets when the cooldown ends', async () => {
    vi.useFakeTimers();
    const request = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', request);
    const pending = loadUnderlyingLogos();
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    expect(resolveLogoUrl({ symbol: 'TCS' })).toContain('/api/logos/image');
    await loadUnderlyingLogos();
    expect(request).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30_000);
    request.mockResolvedValueOnce(Response.json({ TCS: { file: 'TCS.svg' } }));
    await loadUnderlyingLogos();
    expect(request).toHaveBeenCalledTimes(4);
    expect(resolveLogoUrl({ symbol: 'TCS' })).toBe('/brand/underlyings/TCS.svg');
  });

  it('cancels in-flight manifest retries on reset so stale work cannot bleed into later tests', async () => {
    vi.useFakeTimers();
    const staleRequest = vi.fn().mockRejectedValue(new Error('stale outage'));
    vi.stubGlobal('fetch', staleRequest);
    const stalePromise = loadUnderlyingLogos();
    expect(staleRequest).toHaveBeenCalledTimes(1);

    resetLogoRegistryForTests();

    const freshRequest = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ INFY: { file: 'INFY.svg' } })));
    vi.stubGlobal('fetch', freshRequest);
    await vi.advanceTimersByTimeAsync(2_000);
    await stalePromise;
    expect(staleRequest).toHaveBeenCalledTimes(1);
    expect(freshRequest).not.toHaveBeenCalled();
    expect(resolveLogoUrl({ symbol: 'INFY' })).toBeNull();

    await loadUnderlyingLogos();
    expect(freshRequest).toHaveBeenCalledTimes(1);
    expect(resolveLogoUrl({ symbol: 'INFY' })).toBe('/brand/underlyings/INFY.svg');
  });

  it('retries once without a refresh and keeps a monogram after repeated failure', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));
    await loadUnderlyingLogos();
    const { container } = render(<SymbolMark symbol="NIFTY" kind="index" exch="NSE" />);
    const first = container.querySelector('img')!;
    fireEvent.error(first);
    expect(container.firstChild).toHaveTextContent('NF');
    await act(async () => { await vi.advanceTimersByTimeAsync(1499); });
    expect(container.querySelector('img')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const retry = container.querySelector('img')!;
    expect(retry).toHaveAttribute('src', first.getAttribute('src'));
    fireEvent.error(retry);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(container.querySelector('img')).toBeNull();
    expect(container.firstChild).not.toHaveClass('has-art');
    expect(resolveLogoUrl({ symbol: 'NIFTY', kind: 'index', exch: 'NSE' })).toContain('/api/logos/image');
  });

  it('resolves missing manifest symbols via /api/logos/image and memoizes failed symbols in sessionStorage', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({ ok: true, json: async () => ({}) })) as unknown as typeof fetch;
    try {
      const { container, unmount } = render(<SymbolMark symbol="JIOFIN" kind="stock" exch="NSE" variant="card" />);
      await act(async () => {});
      const img = container.querySelector('.ui-symbol-mark__art')!;
      expect(img).toHaveAttribute('src', '/api/logos/image?symbol=JIOFIN&kind=stock&fallback=monogram&exch=NSE');
      fireEvent.error(img);
      expect(container.querySelector('.ui-symbol-mark')).not.toHaveClass('has-art');
      unmount();

      // Re-mounting after failure must not re-request /api/logos/image for the same symbol
      const second = render(<SymbolMark symbol="JIOFIN" kind="stock" exch="NSE" variant="card" />);
      await act(async () => {});
      expect(second.container.querySelector('.ui-symbol-mark__art')).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
