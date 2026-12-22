import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { feedStatus } from '@/pages/market-flow/feed';
import { loadUnderlyings, refreshUnderlyings, type Underlying } from '@/services/underlyings';

const OverviewPage = lazy(() => import('@/pages/overview/OverviewPage').then(m => ({ default: m.OverviewPage })));
const MarketFlowPage = lazy(() => import('@/pages/market-flow/MarketFlowPage').then(m => ({ default: m.MarketFlowPage })));
const OptionChainPage = lazy(() => import('@/pages/option-chain/OptionChainPage').then(m => ({ default: m.OptionChainPage })));
const FuturesPage = lazy(() => import('@/pages/futures/FuturesPage').then(m => ({ default: m.FuturesPage })));
const OiAnalyticsPage = lazy(() => import('@/pages/open-interest/OiAnalyticsPage').then(m => ({ default: m.OiAnalyticsPage })));
const SectorsPage = lazy(() => import('@/pages/sectors/SectorsPage').then(m => ({ default: m.SectorsPage })));
const ApiSetupPage = lazy(() => import('@/pages/setup/ApiSetupPage').then(m => ({ default: m.ApiSetupPage })));
const SettingsPage = lazy(() => import('@/pages/settings/SettingsPage').then(m => ({ default: m.SettingsPage })));
const HelpPage = lazy(() => import('@/pages/help/HelpPage').then(m => ({ default: m.HelpPage })));

export default function App() {
  const [universe, setUniverse] = useState<Underlying[]>([]);
  const providerKey = useRef('');
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    let active = true;
    const syncStatus = (event?: Event) => {
      void feedStatus(true).then(async status => {
        if (!active || !status) return;
        if (status.configured === false && location.pathname !== '/setup' && location.pathname !== '/help' && location.pathname !== '/settings') {
          navigate('/setup', { replace: true });
          return;
        }
        const nextKey = `${status.configured}:${status.provider?.id ?? ''}:${status.universe ?? 0}`;
        if (event || nextKey !== providerKey.current) {
          const list = await (event || providerKey.current ? refreshUnderlyings() : loadUnderlyings());
          if (!active) return;
          providerKey.current = nextKey;
          setUniverse(list);
        }
      });
    };
    syncStatus();
    window.addEventListener('orderflow:provider-changed', syncStatus);
    return () => {
      active = false;
      window.removeEventListener('orderflow:provider-changed', syncStatus);
    };
  }, [navigate, location.pathname, providerKey]);

  return (
    <ErrorBoundary
      resetKey={location.pathname}
      onGoOverview={() => navigate('/overview')}
    >
      <Suspense fallback={<div style={{ padding: 24, fontFamily: 'var(--font-sans)' }}>Loading workspace…</div>}>
        <Routes>
          <Route path="/overview" element={<OverviewPage universe={universe} />} />
          <Route path="/market-flow" element={<MarketFlowPage universe={universe} />} />
          <Route path="/option-chain" element={<OptionChainPage universe={universe} />} />
          <Route path="/futures" element={<FuturesPage universe={universe} />} />
          <Route path="/open-interest" element={<OiAnalyticsPage universe={universe} />} />
          <Route path="/sectors" element={<SectorsPage universe={universe} />} />
          <Route path="/setup" element={<ApiSetupPage />} />
          <Route path="/settings" element={<SettingsPage universe={universe} />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="*" element={<Navigate to="/overview" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
