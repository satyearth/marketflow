import { useSyncExternalStore } from 'react';
import type { ExchangeFilter, InstrumentGroup } from '@/domain/instrumentFilters';

export interface UserPreferences {
  autoRefresh: boolean;
  defaultSymbol: string;
  defaultExchange: ExchangeFilter;
  defaultGroup: InstrumentGroup;
  defaultTimeframe: 'day' | '1h' | '15m';
  compactTables: boolean;
  oiUnit: 'lakh' | 'compact';
  sidebarCollapsed: boolean;
}

const PREF_KEY = 'wb:prefs:v1';

const DEFAULT_PREFERENCES: UserPreferences = {
  autoRefresh: true,
  defaultSymbol: 'NIFTY',
  defaultExchange: 'ALL',
  defaultGroup: 'all',
  defaultTimeframe: 'day',
  compactTables: false,
  oiUnit: 'lakh',
  sidebarCollapsed: false,
};

let current: UserPreferences | null = null;
const listeners = new Set<() => void>();

export function loadPreferences(): UserPreferences {
  if (current) return current;
  // Clear legacy dark-mode key so saved dark preferences cannot leak into the light-only UI.
  try { localStorage.removeItem('preferredTheme'); } catch { /* ignore */ }
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    current = {
      autoRefresh: raw.autoRefresh !== false,
      defaultSymbol: typeof raw.defaultSymbol === 'string' && raw.defaultSymbol ? raw.defaultSymbol : 'NIFTY',
      defaultExchange: raw.defaultExchange === 'NSE' || raw.defaultExchange === 'BSE' ? raw.defaultExchange : 'ALL',
      defaultGroup: ['all', 'indices', 'stocks', 'nifty50'].includes(raw.defaultGroup) ? raw.defaultGroup : 'all',
      defaultTimeframe: raw.defaultTimeframe === '1h' || raw.defaultTimeframe === '15m' ? raw.defaultTimeframe : 'day',
      compactTables: Boolean(raw.compactTables),
      oiUnit: raw.oiUnit === 'compact' ? 'compact' : 'lakh',
      sidebarCollapsed: Boolean(raw.sidebarCollapsed),
    };
  } catch {
    current = { ...DEFAULT_PREFERENCES };
  }
  return current;
}

export function applyPreferencesToDocument(prefs: UserPreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = 'light';
  root.style.colorScheme = 'light';
  root.dataset.density = prefs.compactTables ? 'compact' : 'comfortable';
}

export function updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
  const prev = loadPreferences();
  const next: UserPreferences = { ...prev, ...patch };
  current = next;
  // Explicit settings take precedence over the last selections on each page.
  try {
    if (patch.defaultTimeframe) localStorage.setItem('orderFlow:window:v1', patch.defaultTimeframe);
    if (patch.defaultGroup) {
      localStorage.setItem('orderFlow:scope:v1', patch.defaultGroup === 'nifty50' ? 'stocks' : patch.defaultGroup);
      localStorage.setItem('orderFlow:universe:v1', patch.defaultGroup === 'nifty50' ? 'nifty50' : 'fno');
    }
    if (patch.defaultSymbol) {
      const key = 'orderFlow:optionChainPrefs:v1';
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.setItem(key, JSON.stringify({ ...saved, symbol: patch.defaultSymbol }));
    }
  } catch { /* Preferences still apply in memory when storage is disabled. */ }
  try { localStorage.setItem(PREF_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  applyPreferencesToDocument(next);
  listeners.forEach(fn => fn());
  return next;
}

export function resetPreferences(): UserPreferences {
  const keysToClear = [
    PREF_KEY,
    'preferredTheme',
    'orderFlow:universe:v1',
    'orderFlow:window:v1',
    'orderFlow:scope:v1',
    'orderFlow:optionChainPrefs:v1',
  ];
  for (const k of keysToClear) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
  current = { ...DEFAULT_PREFERENCES };
  applyPreferencesToDocument(current);
  listeners.forEach(fn => fn());
  return current;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export function usePreferences(): UserPreferences {
  return useSyncExternalStore(subscribe, loadPreferences, () => DEFAULT_PREFERENCES);
}
