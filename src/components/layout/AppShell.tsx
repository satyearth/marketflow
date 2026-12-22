import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  ChartPieSlice,
  FlowArrow,
  GearSix,
  List,
  PlugsConnected,
  Pulse,
  Question,
  SidebarSimple,
  SquaresFour,
  Table,
  TrendUp,
  X,
} from '@phosphor-icons/react';
import { feedStatus, type ConnectionState, type FeedStatus } from '@/pages/market-flow/feed';
import { updatePreferences, usePreferences } from '@/services/preferences';
import '@/styles/analytics.css';

interface AppShellProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
}

function MarketFlowMark() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect width="28" height="28" rx="6" fill="#2563EB" />
      <path
        d="M6.5 14H10L12.75 8.5L15.75 19.5L18.25 14H21.5"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Markets',
    items: [
      { to: '/overview', label: 'Overview', icon: <SquaresFour size={16} aria-hidden="true" /> },
      { to: '/market-flow', label: 'Market Flow', icon: <FlowArrow size={16} aria-hidden="true" /> },
      { to: '/sectors', label: 'Sectors', icon: <ChartPieSlice size={16} aria-hidden="true" /> },
    ],
  },
  {
    label: 'Derivatives',
    items: [
      { to: '/option-chain', label: 'Option Chain', icon: <Table size={16} aria-hidden="true" /> },
      { to: '/futures', label: 'Futures', icon: <TrendUp size={16} aria-hidden="true" /> },
      { to: '/open-interest', label: 'Open Interest', icon: <Pulse size={16} aria-hidden="true" /> },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { to: '/setup', label: 'API Connection', icon: <PlugsConnected size={16} aria-hidden="true" /> },
      { to: '/settings', label: 'Settings', icon: <GearSix size={16} aria-hidden="true" /> },
      { to: '/help', label: 'Help', icon: <Question size={16} aria-hidden="true" /> },
    ],
  },
];

function stateTone(cs: ConnectionState | undefined, kindDisplay: string): { dot: 'up' | 'warn' | 'down'; label: string } {
  switch (cs) {
    case 'connected': return { dot: 'up', label: kindDisplay };
    case 'demo_mode': return { dot: 'warn', label: 'Demo (simulated)' };
    case 'market_closed': return { dot: 'warn', label: 'Market closed' };
    case 'connecting': return { dot: 'warn', label: 'Connecting…' };
    case 'not_configured': return { dot: 'down', label: 'Not configured' };
    case 'invalid_credentials': return { dot: 'down', label: 'Invalid key' };
    case 'token_expired': return { dot: 'down', label: 'Token expired' };
    case 'rate_limited': return { dot: 'warn', label: 'Rate limited' };
    case 'data_unavailable':
    case 'connection_failed':
      return { dot: 'down', label: 'Connection failed' };
    default: return { dot: 'warn', label: 'Checking…' };
  }
}

export function AppShell({ title, description, actions, children }: AppShellProps) {
  const prefs = usePreferences();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const wasDrawerOpenRef = useRef(false);

  useEffect(() => {
    setDrawerOpen(false);
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [location.pathname]);

  useEffect(() => {
    let revision = 0;
    const syncStatus = () => {
      const current = ++revision;
      void feedStatus().then(st => { if (current === revision) setStatus(st); });
    };
    syncStatus();
    window.addEventListener('orderflow:provider-changed', syncStatus);
    return () => {
      revision++;
      window.removeEventListener('orderflow:provider-changed', syncStatus);
    };
  }, [location.pathname]);

  useEffect(() => {
    if (drawerOpen) {
      wasDrawerOpenRef.current = true;
      const drawer = drawerRef.current;
      const focusables = drawer
        ? Array.from(drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        : [];
      const closeBtn = drawer?.querySelector<HTMLButtonElement>('button[aria-label="Close navigation menu"]');
      (closeBtn ?? focusables[0])?.focus();

      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setDrawerOpen(false);
          return;
        }
        if (e.key === 'Tab' && drawer) {
          const items = Array.from(
            drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
          ).filter(el => el.offsetParent !== null || el === document.activeElement);
          if (!items.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          const active = document.activeElement;
          if (e.shiftKey) {
            if (!drawer.contains(active) || active === first) {
              e.preventDefault();
              last.focus();
            }
          } else if (!drawer.contains(active) || active === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }

    if (wasDrawerOpenRef.current) {
      wasDrawerOpenRef.current = false;
      menuBtnRef.current?.focus();
    }
    return undefined;
  }, [drawerOpen]);

  const providerLabel = status?.provider?.label ?? 'No API connected';
  const rawKind = status?.provider?.dataKind ?? (status?.configured === false ? 'setup' : 'offline');
  const kindDisplay =
    rawKind === 'live' ? 'Live feed' :
    rawKind === 'delayed' ? 'Delayed feed' :
    rawKind === 'simulated' ? 'Simulated feed' :
    rawKind === 'recorded' ? 'Recorded session' :
    rawKind === 'reconstructed' ? 'Historical archive' :
    rawKind === 'setup' ? 'Setup required' : 'Offline';

  const tone = stateTone(status?.connectionState, kindDisplay);
  const navContent = (
    <nav className="wb-nav" aria-label="Main navigation">
      {NAV_GROUPS.map(group => (
        <div key={group.label} className="wb-nav__group">
          <div className="wb-nav__label">{group.label}</div>
          {group.items.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `wb-nav__link${isActive ? ' is-active' : ''}`}
              title={prefs.sidebarCollapsed ? item.label : undefined}
            >
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );

  return (
    <div className={`wb-shell${prefs.sidebarCollapsed ? ' is-collapsed' : ''}`}>
      {/* Desktop Collapsible Sidebar */}
      <aside className="wb-sidebar" aria-label="Sidebar navigation">
        <div className="wb-sidebar__top">
          <Link to="/overview" className="wb-brand" aria-label="MarketFlow home">
            <span className="wb-brand__mark" aria-hidden="true">
              <MarketFlowMark />
            </span>
            <span className="wb-brand__text">
              <span className="wb-brand__name">MarketFlow</span>
              <span className="wb-brand__sub">By Satyarth</span>
            </span>
          </Link>
          <button
            type="button"
            className="wb-collapse-btn"
            aria-label={prefs.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!prefs.sidebarCollapsed}
            title={prefs.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => updatePreferences({ sidebarCollapsed: !prefs.sidebarCollapsed })}
          >
            <SidebarSimple size={16} aria-hidden="true" />
          </button>
        </div>

        {navContent}

        <div className="wb-sidebar__foot">
          <Link to="/setup" className="wb-conn-pill" title={`${providerLabel} · ${tone.label}`}>
            <span className={`wb-dot is-${tone.dot}`} aria-hidden="true" />
            <span className="wb-sidebar__conn-text">
              <strong>{providerLabel}</strong>
              <span>{tone.label}</span>
            </span>
          </Link>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <>
          <div className="wb-drawer-backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <aside
            ref={drawerRef}
            className="wb-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
          >
            <div className="wb-sidebar__top">
              <Link to="/overview" className="wb-brand" aria-label="MarketFlow home">
                <span className="wb-brand__mark" aria-hidden="true">
                  <MarketFlowMark />
                </span>
                <span className="wb-brand__text">
                  <span className="wb-brand__name">MarketFlow</span>
                  <span className="wb-brand__sub">By Satyarth</span>
                </span>
              </Link>
              <button
                type="button"
                className="wb-collapse-btn"
                aria-label="Close navigation menu"
                onClick={() => setDrawerOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            {navContent}
            <div className="wb-sidebar__foot">
              <Link to="/setup" className="wb-conn-pill">
                <span className={`wb-dot is-${tone.dot}`} aria-hidden="true" />
                <span className="wb-sidebar__conn-text">
                  <strong>{providerLabel}</strong>
                  <span>{tone.label}</span>
                </span>
              </Link>
            </div>
          </aside>
        </>
      )}

      {/* Main Column */}
      <div className="wb-main-col">
        <header className="wb-topbar">
          <div className="wb-topbar__left">
            <button
              ref={menuBtnRef}
              type="button"
              className="wb-mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
            >
              <List size={16} aria-hidden="true" />
            </button>
            <div className="wb-topbar__titles">
              <h1 className="wb-topbar__title">{title}</h1>
              {description && <p className="wb-topbar__desc">{description}</p>}
            </div>
          </div>

          <div className="wb-topbar__right">
            {actions}
            <Link to="/setup" className="wb-status-chip" title={`Source: ${providerLabel} · Click to manage API connection`}>
              <span className={`wb-dot is-${tone.dot}`} aria-hidden="true" />
              <span>{kindDisplay}</span>
            </Link>
          </div>
        </header>

        <div className="wb-scroller" ref={scrollerRef}>
          <main className="wb-content">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
