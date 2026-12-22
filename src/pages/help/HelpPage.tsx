import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CaretDown, MagnifyingGlass } from '@phosphor-icons/react';
import { PageContainer, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';

type HelpCategory =
  | 'All'
  | 'Getting Started'
  | 'API Connection'
  | 'Market Data'
  | 'Market Flow'
  | 'Sectors'
  | 'Option Chain'
  | 'Futures'
  | 'Open Interest'
  | 'Troubleshooting'
  | 'Privacy & Security';

interface HelpTopic {
  id: string;
  category: Exclude<HelpCategory, 'All'>;
  title: string;
  summary: string;
  keywords: string[];
  details: string[];
  link?: { to: string; label: string };
}

const CATEGORIES: readonly HelpCategory[] = [
  'All',
  'Getting Started',
  'API Connection',
  'Market Data',
  'Market Flow',
  'Sectors',
  'Option Chain',
  'Futures',
  'Open Interest',
  'Troubleshooting',
  'Privacy & Security',
];

const TOPICS: readonly HelpTopic[] = [
  {
    id: 'install-launch',
    category: 'Getting Started',
    title: 'Installing, Launching, Starting, Stopping, and Updating Locally',
    summary: 'MarketFlow runs privately on your own computer over localhost with no cloud accounts or remote storage.',
    keywords: ['install', 'windows', 'macos', 'linux', 'install.bat', 'start.bat', 'install.sh', 'start.sh', 'ai', 'update'],
    details: [
      'Windows: Install Node.js (LTS), double-click install.bat once to install packages and build the app, then run start.bat to open MarketFlow in your browser.',
      'macOS & Linux: Make scripts executable if needed (chmod +x install.sh start.sh) and run sh install.sh once followed by sh start.sh (note: POSIX scripts target macOS/Linux and have not been live-tested on this Windows host).',
      'AI-assisted setup: You can ask an AI coding IDE to clone the project and run install.bat / install.sh for you, but never paste your broker API credentials into any AI chat—enter them only inside the local API Connection page.',
      'Stopping & updating: Close the launcher window or press Ctrl+C to stop safely. Updates preserve your local config directory (server/data/) so saved settings remain intact.',
    ],
    link: { to: '/overview', label: 'Go to Overview' },
  },
  {
    id: 'what-is-api',
    category: 'API Connection',
    title: 'What Are an API, Access Token, and Demo Mode?',
    summary: 'Choose between exploring simulated data immediately or connecting your own compatible market-data API.',
    keywords: ['api', 'token', 'demo', 'broker', 'adapter', 'json', 'bridge', 'pricing', 'expire'],
    details: [
      'An API lets your broker or market-data provider send live quotes directly to this local app on your computer. An access token is a temporary key from your provider proving read-only permission.',
      'Most broker access tokens expire daily for security. When a token expires, simply open API Connection and paste a fresh token without editing code.',
      'Demo Mode creates realistic simulated Indian F&O markets locally so you can learn every chart and table without any broker account.',
      'Because different brokers use different API formats and paid or free subscription rules, unsupported APIs require an adapter or a normalized JSON feed via the Custom HTTP / JSON bridge.',
    ],
    link: { to: '/setup', label: 'Open API Connection' },
  },
  {
    id: 'connect-manage-api',
    category: 'API Connection',
    title: 'How to Connect, Test, Disconnect, and Update Your API',
    summary: 'Follow a safe 4-step workflow without losing working credentials.',
    keywords: ['test connection', 'save', 'disconnect', 'delete', 'reconnect', 'http'],
    details: [
      'Open API Connection, choose Your Own API, pick your API connection type (Native Access Token Profile or Custom HTTP / JSON Feed), and enter only the required credentials.',
      'Click Test Connection first. Testing verifies connectivity and sample market coverage without overwriting any already-working connection.',
      'Click Save & Connect to store credentials locally and begin syncing. Switching temporarily to Demo Mode keeps your saved API credentials safely on disk.',
      'Use Disconnect to pause live fetching while keeping credentials saved, or Delete saved credentials (with confirmation) to remove them permanently.',
    ],
    link: { to: '/setup', label: 'Manage API Connection' },
  },
  {
    id: 'data-modes',
    category: 'Market Data',
    title: 'Live, Delayed, Simulated, Recorded, Reconstructed, Stale & Partial Data',
    summary: 'Every screen clearly labels where its numbers come from so simulated or reconstructed paths are never mistaken for live ticks.',
    keywords: ['provenance', 'freshness', 'bhavcopy', 'archive', 'market closed', 'calendar', 'stale', 'unavailable'],
    details: [
      'Live / Delayed: Quotes from your connected market-data provider during or after NSE/BSE market hours (09:15–15:40 IST for the configured derivatives calendar on exchange trading days).',
      'Simulated (Demo): Generated mathematical prices and chains for learning.',
      'Recorded: Previously captured session ticks replayed minute-by-minute (note that option snapshot OI remains as recorded).',
      'Reconstructed 1m: Real exchange end-of-day Bhavcopy settlement/OI combined with synthetic intraday interpolation—not genuine minute exchange history.',
      'Stale / Partial / Unavailable: Highlighted clearly whenever quotes stop updating, only part of an option chain arrives, or an instrument lacks derivatives support.',
    ],
  },
  {
    id: 'stock-vs-index-fo',
    category: 'Market Data',
    title: 'Stock F&O vs Index F&O (and NIFTY Index vs Nifty 50 Stocks)',
    summary: 'Index derivatives settle in points, while Stock F&O contracts quote in Rupees per share.',
    keywords: ['nifty', 'banknifty', 'sensex', 'nifty 50', 'nse', 'bse', 'lot size', 'index'],
    details: [
      'NIFTY (and BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTYNXT50, SENSEX, BANKEX, SENSEX50, FOCIT) are Index derivatives quoted in index points—not Rupees.',
      'Nifty 50 Stocks refers strictly to the 50 individual equity companies in that index, separate from the NIFTY index contract itself.',
      'Each contract trades in fixed Lot Sizes (for example 65 units on NIFTY or stock-specific lots) and supports exchange filters (All F&O, NSE F&O, BSE F&O).',
    ],
    link: { to: '/overview', label: 'Open Overview' },
  },
  {
    id: 'market-flow-guide',
    category: 'Market Flow',
    title: 'Reading Market Flow Fan Chart, Conviction Checks & 15m Zones',
    summary: 'Visualize how every measured F&O instrument moves together relative to Day prev-close or 1h/15m baselines.',
    keywords: ['fan chart', 'conviction', 'accumulation zone', 'rangebound', 'bullish', 'bearish', 'timeframe'],
    details: [
      'Each path tracks percentage return from the previous close (Day) or start of the rolling 1h / 15m window, with bullish and bearish thresholds of ±0.5% for Day, ±0.3% for 1h and ±0.15% for 15m. Smaller moves are rangebound.',
      'Conviction Checks score structural consistency across timeframe alignment, futures OI build-up, spot confirmation, and option OI headroom—displayed as passed/applicable checks.',
      '15-minute Accumulation Zones highlight compact price bands where the sharpest recent futures OI additions clustered; they are historical activity markers, never guaranteed support or resistance.',
    ],
    link: { to: '/market-flow', label: 'Open Market Flow' },
  },
  {
    id: 'sectors-guide',
    category: 'Sectors',
    title: 'Sector Median Performance & Equity Groupings',
    summary: 'Compare equal-weighted median constituent returns across 23 equity sectors separately from Index Derivatives.',
    keywords: ['sector', 'median', 'diverging', 'indices', 'constituent'],
    details: [
      'Each sector bar displays the equal-weighted median futures/spot return of eligible F&O stocks in that sector over Day, 1h, or 15m windows.',
      'Because this is an equal-weighted F&O constituent median rather than a free-float market-cap index, sector medians differ from official exchange sector index levels.',
      'Enable Include Indices to inspect Benchmark Index Derivatives in their own separate group without mixing indices into equity stock sectors.',
    ],
    link: { to: '/sectors', label: 'Open Sectors' },
  },
  {
    id: 'option-chain-pcr-maxpain',
    category: 'Option Chain',
    title: 'Option Chain, PCR, Max Pain, and Support / Resistance Heuristics',
    summary: 'Inspect Calls (CE) on the left, strike prices centered, and Puts (PE) on the right around Spot.',
    keywords: ['ce', 'pe', 'call', 'put', 'itm', 'atm', 'otm', 'pcr', 'max pain', 'support', 'resistance', 'heatmap'],
    details: [
      'Calls (CE) gain intrinsic value if spot finishes above the strike at expiry; Puts (PE) gain value if spot finishes below the strike. Strikes are ITM (in-the-money), ATM (nearest spot), or OTM (out-of-the-money).',
      'OI Put-Call Ratio (Total Put OI ÷ Total Call OI) and Max Pain (minimum aggregate intrinsic buyer payout strike) always compute across the complete selected expiry.',
      'OI Support / Resistance mark the highest Put OI (≤ spot) and Call OI (≥ spot) strikes. Heatmap bars show relative OI concentration—these are positioning heuristics, not guaranteed price barriers or directional forecasts.',
    ],
    link: { to: '/option-chain', label: 'Open Option Chain' },
  },
  {
    id: 'greeks-iv-payoff',
    category: 'Option Chain',
    title: 'Implied Volatility (IV), Option Greeks & Payoff Calculator',
    summary: 'Understand option sensitivity estimates and model expiry P&L scenarios before building multi-leg strategies.',
    keywords: ['delta', 'gamma', 'theta', 'vega', 'rho', 'black-scholes', 'payoff', 'break-even', 'straddle', 'smile'],
    details: [
      'Delta (Δ) estimates option price change per 1-unit spot move; Gamma (Γ) tracks Delta change; Theta (Θ) estimates daily time decay; Vega (ν) measures sensitivity to 1% IV change; Rho (ρ) reflects interest-rate sensitivity.',
      'When vendor Greeks are unavailable or partial, European Black-Scholes estimates (continuous rate r = 6.5%, dividend yield q = 0) fill missing figures and are clearly labeled Model-derived.',
      'Payoff Calculator plots theoretical expiry P&L in Rupees across Buy/Sell Call/Put legs (lots × lot size) and Break-even points, excluding brokerage, STT, and taxes.',
    ],
    link: { to: '/option-chain', label: 'Try Payoff Calculator' },
  },
  {
    id: 'futures-basis-carry',
    category: 'Futures',
    title: 'Futures Contracts, Basis, Annualized Carry & Multi-Month OI',
    summary: 'Compare Near, Next, and Far expiry contracts, spot premium/discount, and contract OI distribution.',
    keywords: ['futures', 'basis', 'premium', 'discount', 'carry', 'rollover', 'candlestick', 'dte'],
    details: [
      'Futures Basis = Futures Price − Spot Price (Basis % = Basis ÷ Spot). Positive basis indicates a futures premium; negative indicates a discount.',
      'Annualized Implied Carry converts Basis % to an annualized rate using days-to-expiry (valid only when futures expiry exceeds 1 day).',
      'Multi-Month OI sums Near, Next, and Far contracts to reduce expiry-week rollover distortions without eliminating all rollover effects. Next+Far % measures active OI distribution across contracts, not executed rollover volume.',
    ],
    link: { to: '/futures', label: 'Open Futures' },
  },
  {
    id: 'buildup-oi-analytics',
    category: 'Open Interest',
    title: 'Understanding Build-up Classifications & Open Interest Change',
    summary: 'Combine price direction with Open Interest additions or reductions—never interpret OI changes alone as bullish or bearish.',
    keywords: ['long build-up', 'short build-up', 'short covering', 'long unwinding', 'neutral', 'scatter'],
    details: [
      'Long Build-up: Price rises + OI increases (fresh long/short interest with buyers lifting offers). Short Build-up: Price falls + OI increases.',
      'Short Covering: Price rises + OI decreases (existing positions closing as price rebounds). Long Unwinding: Price falls + OI decreases.',
      'Neutral indicates insufficient directional or OI change threshold, while Insufficient Data marks instruments missing futures OI comparisons. Increasing OI alone can be either Long or Short Build-up.',
    ],
    link: { to: '/open-interest', label: 'Open Open Interest' },
  },
  {
    id: 'privacy-security',
    category: 'Privacy & Security',
    title: 'How MarketFlow Handles Credentials, Local Caches & Privacy',
    summary: 'Local-first storage with strict separation between preferences, API credentials, and cached market data.',
    keywords: ['privacy', 'security', 'local', 'credentials', 'cache', 'logos', 'reset'],
    details: [
      'Your API credentials are encrypted locally on your computer and transmitted only to your chosen API provider over HTTPS (or an explicit localhost bridge)—never to third parties or browser localStorage.',
      'Resetting UI preferences in Settings restores only visual and filter defaults; saved API credentials, historical archives, and cached logos stay untouched.',
      'Local HTTP endpoints validate Host/Origin headers to guard against unauthorized cross-origin access.',
    ],
    link: { to: '/settings', label: 'Review Settings' },
  },
  {
    id: 'troubleshooting-guide',
    category: 'Troubleshooting',
    title: 'Troubleshooting Connections, Missing Data, Ports & Refresh Issues',
    summary: 'Quick checks when a feed stops updating, credentials fail, or the local browser page cannot load.',
    keywords: ['error', '401', '429', 'rate limit', 'port', 'not running', 'stale', 'missing oi', 'market closed', 'refresh'],
    details: [
      'Not connected / Invalid or expired credentials: Open API Connection, generate a fresh daily access token from your provider, and click Test Connection before saving.',
      'Unsupported API or missing OI/candles: Ensure your chosen adapter or Custom HTTP bridge matches MarketFlow’s normalized endpoints; unsupported symbols are flagged rather than filled with fake data.',
      'Rate limits (HTTP 429) or stale quotes: Manual only pauses automatic Option Chain refreshes. Background collection continues. Check your provider limits and session hours (09:15–15:40 IST for the configured derivatives calendar).',
      'Local server not running / port busy: Stop old terminal windows and run start.bat (or npm run launch); the launcher detects busy ports and selects a free localhost port cleanly. Never share logs containing raw tokens.',
    ],
    link: { to: '/setup', label: 'Check API Connection' },
  },
];

export function HelpPage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<HelpCategory>('All');
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({ 'install-launch': true });
  const catTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleCategoryKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = CATEGORIES.indexOf(category);
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % CATEGORIES.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + CATEGORIES.length) % CATEGORIES.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = CATEGORIES.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      setCategory(CATEGORIES[nextIdx]);
      catTabRefs.current[nextIdx]?.focus();
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TOPICS.filter(t => {
      if (category !== 'All' && t.category !== category) return false;
      if (!q) return true;
      return t.title.toLowerCase().includes(q)
        || t.summary.toLowerCase().includes(q)
        || t.category.toLowerCase().includes(q)
        || t.keywords.some(k => k.toLowerCase().includes(q))
        || t.details.some(d => d.toLowerCase().includes(q));
    });
  }, [query, category]);

  const searching = query.trim().length > 0;
  const isTopicOpen = (id: string) => searching || Boolean(openIds[id]);
  const toggleTopic = (id: string) => setOpenIds(prev => ({ ...prev, [id]: !prev[id] }));

  const allExpanded = filtered.length > 0 && filtered.every(t => isTopicOpen(t.id));
  const toggleExpandAll = () => {
    const next: Record<string, boolean> = { ...openIds };
    for (const t of filtered) next[t.id] = !allExpanded;
    setOpenIds(next);
  };

  const resetFilters = () => {
    setQuery('');
    setCategory('All');
  };

  return (
    <WorkspaceLayout
      title="Help & Concepts"
      description="Beginner-friendly guide to connecting an API, reading charts, and F&O terminology."
    >
      <PageContainer variant="readable">
        <div className="help-page">
          {/* Search & Category Controls */}
        <section className="help-controls" aria-label="Help search and categories">
          <div className="help-search-row">
            <div className="help-search-wrap">
              <MagnifyingGlass size={16} aria-hidden="true" className="help-search-icon" />
              <input
                type="search"
                className="help-search-input"
                placeholder="Search help and concepts…"
                aria-label="Search help topics"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </div>
            {(query.trim() !== '' || category !== 'All') && (
              <Button size="S" intent="secondary" onClick={resetFilters}>
                Reset
              </Button>
            )}
            <Button size="S" intent="secondary" onClick={toggleExpandAll} disabled={filtered.length === 0}>
              {allExpanded ? 'Collapse All' : 'Expand All'}
            </Button>
            <span className="an-muted" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
              {filtered.length} {filtered.length === 1 ? 'topic' : 'topics'} shown
            </span>
          </div>

          <div className="help-cats" role="tablist" aria-label="Help categories" onKeyDown={handleCategoryKeyDown}>
            {CATEGORIES.map((c, idx) => {
              const active = category === c;
              return (
                <button
                  key={c}
                  ref={el => { catTabRefs.current[idx] = el; }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className={`help-cat-btn${active ? ' is-active' : ''}`}
                  onClick={() => setCategory(c)}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </section>

        {/* Expandable Accordion Topics */}
        <section className="help-topics" aria-label="Help topics">
          {filtered.map(topic => {
            const open = isTopicOpen(topic.id);
            return (
              <article key={topic.id} className={`help-topic${open ? ' is-open' : ''}`}>
                <button
                  type="button"
                  className="help-topic__trigger"
                  aria-expanded={open}
                  onClick={() => toggleTopic(topic.id)}
                >
                  <span className="help-topic__head">
                    <span className="help-topic__title-row">
                      <h2 className="help-topic__title">{topic.title}</h2>
                      <span className="help-topic__cat">{topic.category}</span>
                    </span>
                    <p className="help-topic__summary">{topic.summary}</p>
                  </span>
                  <CaretDown size={16} weight="bold" aria-hidden="true" className="help-topic__caret" />
                </button>

                {open && (
                  <div className="help-topic__body">
                    <ul className="help-topic__list">
                      {topic.details.map((line, idx) => <li key={idx}>{line}</li>)}
                    </ul>
                    {topic.link && (
                      <Link to={topic.link.to} className="help-topic__link">
                        <span>{topic.link.label}</span>
                        <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {filtered.length === 0 && (
            <div className="set-card">
              <p className="set-field__label" style={{ margin: 0 }}>No help topics matched “{query}”.</p>
              <p className="set-field__desc">Try searching a broader term like Max Pain, Basis, API, or Market Flow, or reset the filter.</p>
              <div>
                <Button size="S" intent="secondary" onClick={resetFilters}>Reset search &amp; category</Button>
              </div>
            </div>
          )}
        </section>

          {/* Concise Educational Disclaimer */}
          <footer className="help-disclaimer" role="note">
            MarketFlow is intended for market analysis, education, and learning. Market data may be delayed, incomplete, simulated, or provider-dependent. Analytical indicators are not guaranteed predictions or investment recommendations.
          </footer>
        </div>
      </PageContainer>
    </WorkspaceLayout>
  );
}
