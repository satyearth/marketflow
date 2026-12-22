import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CaretDown, Check } from '@phosphor-icons/react';

interface SelectMenuOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface SelectMenuProps<T extends string = string> {
  value: T;
  options: readonly SelectMenuOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  minWidth?: number;
  disabled?: boolean;
}

function findNextEnabledIndex<T extends string>(
  options: readonly SelectMenuOption<T>[],
  start: number,
  step: 1 | -1,
): number {
  const len = options.length;
  if (len === 0) return -1;
  for (let offset = 1; offset <= len; offset++) {
    const idx = (start + step * offset + len) % len;
    if (!options[idx]?.disabled) return idx;
  }
  return -1;
}

function findEdgeEnabledIndex<T extends string>(
  options: readonly SelectMenuOption<T>[],
  fromEnd: boolean,
): number {
  if (fromEnd) {
    for (let i = options.length - 1; i >= 0; i--) {
      if (!options[i]?.disabled) return i;
    }
    return -1;
  }
  for (let i = 0; i < options.length; i++) {
    if (!options[i]?.disabled) return i;
  }
  return -1;
}

/**
 * Custom accessible listbox selector styled to MarketFlow's light design tokens,
 * rendered into a fixed portal so menus never clip inside toolbars or scroll containers.
 */
export function SelectMenu<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  minWidth = 148,
  disabled = false,
}: SelectMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; minW: number; maxH: number }>({
    top: 0,
    left: 0,
    minW: minWidth,
    maxH: 280,
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const selectedIndex = Math.max(0, options.findIndex(o => o.value === value));
  const selected = options[selectedIndex] ?? options[0];

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const estH = Math.min(280, options.length * 34 + 10);
      const below = vh - rect.bottom - 10;
      const above = rect.top - 10;
      const flipUp = below < estH && above > below;
      const maxH = Math.max(120, Math.min(280, flipUp ? above : below));
      const minW = Math.max(minWidth, Math.round(rect.width));
      const left = Math.max(8, Math.min(rect.left, vw - minW - 8));
      setPos(
        flipUp
          ? { bottom: vh - rect.top + 4, left, minW, maxH }
          : { top: rect.bottom + 4, left, minW, maxH },
      );
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, options.length, minWidth]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onOtherOpen = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail !== listId) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('orderflow:menu-open', onOtherOpen);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('orderflow:menu-open', onOtherOpen);
    };
  }, [open, listId]);

  const commit = (idx: number) => {
    const opt = options[idx];
    if (opt && !opt.disabled) onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        const initial = options[selectedIndex]?.disabled
          ? findEdgeEnabledIndex(options, false)
          : selectedIndex;
        setActiveIndex(initial);
        setOpen(true);
      } else if (e.key === 'Enter' || e.key === ' ') {
        commit(activeIndex >= 0 ? activeIndex : selectedIndex);
      } else {
        const step: 1 | -1 = e.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex(i => {
          const base = i < 0 ? (options[selectedIndex]?.disabled ? -1 : selectedIndex) : i;
          return findNextEnabledIndex(options, base < 0 ? (step === 1 ? -1 : 0) : base, step);
        });
      }
    } else if (e.key === 'Home' && open) {
      e.preventDefault();
      setActiveIndex(findEdgeEnabledIndex(options, false));
    } else if (e.key === 'End' && open) {
      e.preventDefault();
      setActiveIndex(findEdgeEnabledIndex(options, true));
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
        disabled={disabled}
        className={`wb-select-trigger${open ? ' is-open' : ''}${disabled ? ' is-disabled' : ''}`}
        style={{ minWidth }}
        onClick={() => {
          if (disabled) return;
          setActiveIndex(selectedIndex);
          setOpen(o => {
            const next = !o;
            if (next) window.dispatchEvent(new CustomEvent('orderflow:menu-open', { detail: listId }));
            return next;
          });
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="wb-select-trigger__label">{selected?.label ?? ''}</span>
        <CaretDown size={14} weight="bold" aria-hidden="true" className="wb-select-trigger__caret" />
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className="wb-select-popover"
          style={{
            top: pos.top,
            bottom: pos.bottom,
            left: pos.left,
            minWidth: pos.minW,
            maxHeight: pos.maxH,
          }}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === activeIndex;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                disabled={opt.disabled}
                aria-selected={isSelected}
                className={`wb-select-option${isSelected ? ' is-selected' : ''}${isHighlighted ? ' is-highlighted' : ''}`}
                onMouseEnter={() => { if (!opt.disabled) setActiveIndex(idx); }}
                onClick={() => commit(idx)}
              >
                <span className="wb-select-option__label">{opt.label}</span>
                {isSelected && <Check size={14} weight="bold" aria-hidden="true" />}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
