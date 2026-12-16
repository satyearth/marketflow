import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CaretDown, Check, MagnifyingGlass } from '@phosphor-icons/react';
import { SymbolMark } from './SymbolMark';
import type { Underlying } from '@/services/underlyings';

interface SearchableSymbolSelectProps {
  value: string;
  instruments: readonly Underlying[];
  isSupported?: (u: Underlying) => boolean;
  onChange: (symbol: string) => void;
  ariaLabel?: string;
  placeholder?: string;
}

/**
 * Single accessible 36px searchable instrument selector replacing redundant
 * separate search-input + native-select pairs across derivatives pages.
 */
export function SearchableSymbolSelect({
  value,
  instruments,
  isSupported,
  onChange,
  ariaLabel = 'Select underlying symbol',
  placeholder = 'Search symbol or company…',
}: SearchableSymbolSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxH: number }>({
    top: 0,
    left: 0,
    width: 310,
    maxH: 340,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const selected = useMemo(
    () => instruments.find(u => u.symbol === value) ?? instruments[0] ?? null,
    [instruments, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return instruments;
    return instruments.filter(u =>
      u.symbol.toLowerCase().includes(q)
      || u.name.toLowerCase().includes(q)
      || u.exch.toLowerCase().includes(q),
    );
  }, [instruments, query]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(340, Math.max(260, Math.round(rect.width)));
      const below = vh - rect.bottom - 12;
      const above = rect.top - 12;
      const flipUp = below < 220 && above > below;
      const maxH = Math.max(160, Math.min(340, flipUp ? above : below));
      const left = Math.max(8, Math.min(rect.left, vw - width - 8));
      setPos(
        flipUp
          ? { bottom: vh - rect.top + 4, left, width, maxH }
          : { top: rect.bottom + 4, left, width, maxH },
      );
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const t = requestAnimationFrame(() => searchRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onOtherOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== listId) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('orderflow:menu-open', onOtherOpen);
    return () => {
      cancelAnimationFrame(t);
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('orderflow:menu-open', onOtherOpen);
    };
  }, [open, listId]);

  const commit = (idx: number) => {
    const item = filtered[idx];
    if (!item) return;
    if (isSupported && !isSupported(item)) return;
    onChange(item.symbol);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex(i => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex(i => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      commit(activeIndex);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className={`wb-select-trigger wb-sym-trigger${open ? ' is-open' : ''}`}
        onClick={() => {
          setQuery('');
          setActiveIndex(0);
          setOpen(o => {
            const next = !o;
            if (next) window.dispatchEvent(new CustomEvent('orderflow:menu-open', { detail: listId }));
            return next;
          });
        }}
        onKeyDown={handleKeyDown}
      >
        <span className="wb-sym-trigger__val">
          {selected && (
            <SymbolMark
              symbol={selected.symbol}
              kind={selected.kind}
              exch={selected.exch}
              variant="table"
              showTitle={false}
            />
          )}
          <span className="wb-sym-trigger__sym">{selected?.symbol ?? value}</span>
          {selected && (
            <span className="wb-sym-trigger__meta">
              {selected.exch} · Lot {selected.lot}
            </span>
          )}
        </span>
        <CaretDown size={14} weight="bold" aria-hidden="true" className="wb-select-trigger__caret" />
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          className="wb-select-popover wb-sym-popover"
          style={{
            top: pos.top,
            bottom: pos.bottom,
            left: pos.left,
            width: pos.width,
            maxHeight: pos.maxH,
          }}
        >
          <div className="wb-sym-search-wrap">
            <MagnifyingGlass size={14} aria-hidden="true" className="wb-sym-search-icon" />
            <input
              ref={searchRef}
              type="search"
              className="wb-sym-search-input"
              placeholder={placeholder}
              aria-label="Filter symbols"
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleKeyDown}
            />
          </div>
          <div id={listId} role="listbox" aria-label="Matching instruments" className="wb-sym-list">
            {filtered.length === 0 ? (
              <div className="wb-sym-empty">No matching F&amp;O instruments</div>
            ) : (
              filtered.map((u, idx) => {
                const ok = !isSupported || isSupported(u);
                const isSelected = u.symbol === value;
                const isHighlighted = idx === activeIndex;
                return (
                  <button
                    key={`${u.exch}-${u.symbol}`}
                    type="button"
                    role="option"
                    data-value={u.symbol}
                    disabled={!ok}
                    aria-selected={isSelected}
                    className={`wb-select-option wb-sym-option${isSelected ? ' is-selected' : ''}${isHighlighted ? ' is-highlighted' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => commit(idx)}
                  >
                    <SymbolMark symbol={u.symbol} kind={u.kind} exch={u.exch} variant="table" showTitle={false} />
                    <span className="wb-sym-option__info">
                      <span className="wb-sym-option__top">
                        <strong>{u.symbol}</strong>
                        <span className="wb-sym-option__badge">
                          {u.exch} {u.kind === 'index' ? 'Index' : 'Stock'} · Lot {u.lot}
                        </span>
                      </span>
                      <span className="wb-sym-option__name">{u.name}{ok ? '' : ' (Unsupported)'}</span>
                    </span>
                    {isSelected && <Check size={14} weight="bold" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
