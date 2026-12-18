import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  clearLogoFailure,
  loadUnderlyingLogos,
  logoIdentity,
  logoRetryDelay,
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

type SymbolMarkVariant = 'table' | 'card' | 'detail';

const SYMBOL_MARK_SIZES: Record<SymbolMarkVariant, number> = {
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

export function SymbolMark(props: SymbolMarkProps) {
  // Remount only when the instrument changes. Never clear a synchronous cache hit
  // in a passive effect after the browser has already delivered its load event.
  const { symbol, exch } = logoIdentity(props);
  return (
    <InstrumentMark
      key={JSON.stringify([symbol, exch, props.kind, props.isin, props.src])}
      {...props}
      symbol={symbol}
      exch={exch}
      label={props.symbol}
    />
  );
}

function InstrumentMark({
  label,
  symbol,
  kind = 'stock',
  variant,
  size,
  exch,
  isin,
  src,
  showTitle = true,
  className = '',
}: SymbolMarkProps & { label: string }) {
  const monogram = symbolMonogram(symbol);
  const resolvedSize = size ?? (variant ? SYMBOL_MARK_SIZES[variant] : SYMBOL_MARK_SIZES.table);
  const variantClass = variant ? ` is-${variant}` : '';

  const [art, setArt] = useState(() => src || resolveLogoUrl({ symbol, kind, exch, isin }));
  const [loaded, setLoaded] = useState(false);
  const [wide, setWide] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const image = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (src || art || attempt > 1) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const opts = { symbol, kind, exch, isin };
    void loadUnderlyingLogos().then(() => {
      if (cancelled) return;
      const delay = logoRetryDelay(opts);
      if (!delay) setArt(resolveLogoUrl(opts));
      else timer = setTimeout(() => {
        setAttempt(1);
        setArt(resolveLogoUrl(opts, true));
      }, delay);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [art, attempt, symbol, kind, exch, isin, src]);

  useLayoutEffect(() => {
    const img = image.current;
    if (img?.complete && img.naturalWidth > 0) {
      setWide(img.naturalWidth / img.naturalHeight > 1.6);
      setLoaded(true);
    }
  }, [art]);

  return (
    <span
      className={`ui-symbol-mark is-${kind}${variantClass}${art && loaded ? ' has-art' : ''}${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
      style={{ ['--mark-size' as string]: `${resolvedSize}px` }}
      role="img"
      aria-label={label}
      title={showTitle ? label : undefined}
    >
      <span className="ui-symbol-mark__text" aria-hidden="true">{monogram}</span>
      {art && (
        <img
          className="ui-symbol-mark__art"
          ref={image}
          src={art}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          onError={() => {
            if (!src) rememberLogoFailure({ symbol, kind, exch }, attempt > 0);
            setArt(null);
            setAttempt(attempt + 1);
            setLoaded(false);
          }}
          onLoad={event => {
            if (!src) clearLogoFailure({ symbol, kind, exch });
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
