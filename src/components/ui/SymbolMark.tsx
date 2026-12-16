import { useEffect, useState } from 'react';
import {
  loadUnderlyingLogos,
  rememberLogoFailure,
  resolveLogoUrl,
} from '@/services/underlyingLogos';
import './symbol-mark.css';

/*
 * Standardized instrument logo and monogram fallback.
 *
 * Size variants match the MarketFlow design system:
 *   - table:  24 x 24px
 *   - card:   28 x 28px
 *   - detail: 40 x 40px
 *
 * Resolution priority:
 *   1. Explicit `src` override
 *   2. Curated local asset in public/brand/underlyings/
 *   3. Server-cached / on-demand Dharun Logo API via /api/logos/image
 *   4. Crisp monogram fallback (memoized per session if missing/offline)
 */

const INDEX_MONOGRAM: Record<string, string> = {
  NIFTY: 'NF',
  BANKNIFTY: 'BN',
  FINNIFTY: 'FN',
  MIDCPNIFTY: 'MC',
  NIFTYNXT50: 'N5',
  SENSEX: 'SX',
  SENSEX50: 'S5',
  BANKEX: 'BX',
  FOCIT: 'IT',
};

export type SymbolMarkVariant = 'table' | 'card' | 'detail';

export const SYMBOL_MARK_SIZES: Record<SymbolMarkVariant, number> = {
  table: 24,
  card: 28,
  detail: 40,
};

export function symbolMonogram(symbol: string): string {
  const key = (symbol || '').trim().toUpperCase();
  if (INDEX_MONOGRAM[key]) return INDEX_MONOGRAM[key];
  const letters = key.replace(/[^A-Z0-9]/g, '');
  return letters.slice(0, 2) || '—';
}

interface SymbolMarkProps {
  symbol: string;
  kind?: 'index' | 'stock';
  variant?: SymbolMarkVariant;
  /** Explicit pixel edge (overrides variant size when needed). */
  size?: number;
  exch?: string;
  isin?: string;
  /** Overrides resolved artwork. The monogram stays as fallback. */
  src?: string;
  showTitle?: boolean;
  className?: string;
}

export function SymbolMark({
  symbol,
  kind = 'stock',
  variant,
  size,
  exch,
  isin,
  src,
  showTitle = true,
  className = '',
}: SymbolMarkProps) {
  const monogram = symbolMonogram(symbol);
  const resolvedSize = size ?? (variant ? SYMBOL_MARK_SIZES[variant] : SYMBOL_MARK_SIZES.table);
  const variantClass = variant ? ` is-${variant}` : '';

  const [held, setHeld] = useState<string | null>(() =>
    src ? null : resolveLogoUrl({ symbol, kind, exch, isin }),
  );
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    if (src) {
      setFailed(false);
      setLoaded(false);
      setWide(false);
      return;
    }
    let cancelled = false;
    setFailed(false);
    setLoaded(false);
    setWide(false);
    setHeld(resolveLogoUrl({ symbol, kind, exch, isin }));
    void loadUnderlyingLogos().then(() => {
      if (!cancelled) {
        setHeld(resolveLogoUrl({ symbol, kind, exch, isin }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [symbol, kind, exch, isin, src]);

  const art = failed ? null : (src ?? held);

  useEffect(() => {
    setLoaded(false);
  }, [art]);

  return (
    <span
      className={`ui-symbol-mark is-${kind}${variantClass}${art && loaded ? ' has-art' : ''}${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
      style={{ ['--mark-size' as string]: `${resolvedSize}px` }}
      role="img"
      aria-label={symbol}
      title={showTitle ? symbol : undefined}
    >
      <span className="ui-symbol-mark__text" aria-hidden="true">{monogram}</span>
      {art && (
        <img
          className="ui-symbol-mark__art"
          src={art}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          onError={() => {
            if (!src) rememberLogoFailure({ symbol, kind, exch });
            setFailed(true);
          }}
          onLoad={event => {
            const image = event.currentTarget;
            if (image.naturalWidth && image.naturalHeight) {
              setWide(image.naturalWidth / image.naturalHeight > 1.6);
            }
            setLoaded(true);
          }}
        />
      )}
    </span>
  );
}
