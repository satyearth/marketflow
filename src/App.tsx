import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { feedStatus } from '@/features/market-flow/feed';
import { loadUnderlyings, refreshUnderlyings, type Underlying } from '@/lib/underlyings';

const OverviewPage = lazy(() => import('@/features/overview/OverviewPage').then(m => ({ default: m.OverviewPage })));
const MarketFlowPage = lazy(() => import('@/features/market-flow/MarketFlowPage').then(m => ({ default: m.MarketFlowPage })));
const OptionChainPage = lazy(() => import('@/features/option-chain/OptionChainPage').then(m => ({ default: m.OptionChainPage })));
const FuturesPage = lazy(() => import('@/features/futures/FuturesPage').then(m => ({ default: m.FuturesPage })));
const OiAnalyticsPage = lazy(() => import('@/features/open-interest/OiAnalyticsPage').then(m => ({ default: m.OiAnalyticsPage })));
const SectorsPage = lazy(() => import('@/features/sectors/SectorsPage').then(m => ({ default: m.SectorsPage })));
const ApiSetupPage = lazy(() => import('@/features/setup/ApiSetupPage').then(m => ({ default: m.ApiSetupPage })));
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage').then(m => ({ default: m.SettingsPage })));
const HelpPage = lazy(() => import('@/features/help/HelpPage').then(m => ({ default: m.HelpPage })));

export default function App() {
  const [universe, setUniverse] = useState<Underlying[]>([]);
  const [providerKey, setProviderKey] = useState<string>('');
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    void loadUnderlyings().then(setUniverse);
  }, []);

  useEffect(() => {
    let active = true;
    const syncStatus = () => {
      void feedStatus(true).then(status => {
        if (!active || !status) return;
        if (status.configured === false && location.pathname !== '/setup' && location.pathname !== '/help' && location.pathname !== '/settings') {
          navigate('/setup', { replace: true });
          return;
        }
        const nextKey = `${status.configured}:${status.provider?.id ?? ''}:${status.universe ?? 0}`;
        if (nextKey !== providerKey) {
          setProviderKey(nextKey);
          void refreshUnderlyings().then(list => { if (active && list.length) setUniverse(list); });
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
  );
}
