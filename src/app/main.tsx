import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { installUiTooltips } from '@/services/uiTooltips';
import { applyPreferencesToDocument, loadPreferences } from '@/services/preferences';
import { loadUnderlyings } from '@/services/underlyings';
import { dismissBootSplash, settleWithin } from '@/services/bootstrap';
import '@/styles/design-system.css';

applyPreferencesToDocument(loadPreferences());

// Resolve dynamic/catalogue underlyings before mounting without blocking boot indefinitely.
settleWithin(loadUnderlyings()).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
  requestAnimationFrame(() => dismissBootSplash());
  installUiTooltips();
});
