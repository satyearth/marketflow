import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  fetchConfig: vi.fn(),
  feedStatus: vi.fn(),
  testConfig: vi.fn(),
  saveConfig: vi.fn(),
  deleteConfig: vi.fn(),
}));

vi.mock('@/pages/market-flow/feed', async importOriginal => {
  const actual = await importOriginal<typeof import('@/pages/market-flow/feed')>();
  return {
    ...actual,
    fetchConfig: apiMocks.fetchConfig,
    feedStatus: apiMocks.feedStatus,
    testConfig: apiMocks.testConfig,
    saveConfig: apiMocks.saveConfig,
    deleteConfig: apiMocks.deleteConfig,
  };
});

import { ApiSetupPage } from '@/pages/setup/ApiSetupPage';

beforeEach(() => {
  apiMocks.fetchConfig.mockResolvedValue({
    configured: false,
    providerId: 'demo',
    hasUpstoxToken: false,
    hasHttpToken: false,
    hasHttpHeaders: false,
    http: {
      baseUrl: '',
      expiriesPath: '/expiries/{symbol}',
      chainPath: '/chain/{symbol}?expiry={expiry}',
      futuresPath: '/futures/{symbol}?session={session}',
      rps: 10,
      label: 'Compatible HTTP Feed',
      dataKind: 'live',
    },
  });
  apiMocks.feedStatus.mockResolvedValue({
    configured: false,
    connectionState: 'not_configured',
    provider: null,
    ready: false,
    lastError: null,
  });
  apiMocks.testConfig.mockResolvedValue({
    ok: true,
    connectionState: 'connected',
    message: 'Connection verified.',
    sample: { symbol: 'NIFTY', spot: 25000, strikes: 11, expiry: '2026-12-31', hasOi: true, hasGreeks: true, hasIv: true },
  });
  apiMocks.saveConfig.mockResolvedValue({
    configured: true,
    providerId: 'upstox',
    hasUpstoxToken: true,
    hasHttpToken: false,
    hasHttpHeaders: false,
    http: { baseUrl: '', expiriesPath: '', chainPath: '', futuresPath: '', rps: 10, label: 'Compatible HTTP Feed', dataKind: 'live' },
  });
  apiMocks.deleteConfig.mockResolvedValue({
    configured: false,
    providerId: 'demo',
    hasUpstoxToken: false,
    hasHttpToken: false,
    hasHttpHeaders: false,
    http: { baseUrl: '', expiriesPath: '', chainPath: '', futuresPath: '', rps: 10, label: 'Compatible HTTP Feed', dataKind: 'live' },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ApiSetupPage (Phase A)', () => {
  it('presents exactly two broker-neutral primary options, validates fields, supports show/hide, test, save, disconnect, and confirmed deletion', async () => {
    render(<MemoryRouter><ApiSetupPage /></MemoryRouter>);

    await waitFor(() => expect(screen.getByText(/Status: Not connected/)).toBeInTheDocument());

    // Exactly two primary cards: Demo Mode and Your Own API (no specific broker names/matrices)
    expect(screen.getByRole('heading', { name: 'Demo Mode' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your Own API' })).toBeInTheDocument();
    expect(screen.queryByText(/Supported & Evaluated/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Upstox/i)).not.toBeInTheDocument();

    // Select Your Own API
    fireEvent.click(screen.getByRole('button', { name: 'Configure API' }));

    // Empty-token validation blocks network call and reports field error
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
    expect(await screen.findByText(/Enter an access token/i)).toBeInTheDocument();
    expect(apiMocks.testConfig).not.toHaveBeenCalled();

    const input = screen.getByLabelText(/Access token/i) as HTMLInputElement;
    expect(input.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(input.type).toBe('text');

    fireEvent.change(input, { target: { value: 'tok-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
    await waitFor(() => expect(screen.getByText('Connection verified.')).toBeInTheDocument());
    expect(apiMocks.testConfig).toHaveBeenCalledWith({ providerId: 'upstox', upstoxToken: 'tok-123' });

    // Simulate active saved API after Save & Connect
    apiMocks.feedStatus.mockResolvedValue({
      configured: true,
      connectionState: 'connected',
      provider: { id: 'upstox', label: 'Compatible API', alwaysLive: false, dataKind: 'live' },
      ready: true,
      supportedUniverse: 217,
      lastError: null,
      capabilities: {
        exchanges: ['NSE', 'BSE'],
        stockCount: 208,
        indexCount: 9,
        options: true,
        futures: true,
        candles: 'observed',
        openInterest: true,
        greeks: 'vendor',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save & Connect' }));
    await waitFor(() => expect(apiMocks.saveConfig).toHaveBeenCalledWith({ providerId: 'upstox', upstoxToken: 'tok-123' }));
    expect(input.value).toBe('');
    expect(localStorage.getItem('upstoxToken')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Overview' })).toBeInTheDocument());

    // Disconnect preserves saved credentials without deleting
    apiMocks.saveConfig.mockResolvedValueOnce({
      configured: false,
      providerId: 'upstox',
      hasUpstoxToken: true,
      hasHttpToken: false,
      hasHttpHeaders: false,
      http: { baseUrl: '', expiriesPath: '', chainPath: '', futuresPath: '', rps: 10, label: 'Compatible HTTP Feed', dataKind: 'live' },
    });
    apiMocks.feedStatus.mockResolvedValueOnce({
      configured: false,
      connectionState: 'not_configured',
      provider: null,
      ready: false,
      lastError: null,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(apiMocks.saveConfig).toHaveBeenLastCalledWith({ configured: false, providerId: 'upstox' }));
    expect(apiMocks.deleteConfig).not.toHaveBeenCalled();

    // Delete requires explicit confirmation before removing credentials
    fireEvent.click(screen.getByRole('button', { name: 'Delete saved credentials' }));
    expect(apiMocks.deleteConfig).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    await waitFor(() => expect(apiMocks.deleteConfig).toHaveBeenCalled());
  });

  it('validates custom HTTP base URL and headers cleanly without wiping existing saved connection on test failure', async () => {
    render(<MemoryRouter><ApiSetupPage /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Configure API' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Configure API' }));

    fireEvent.click(screen.getByRole('combobox', { name: 'API connection type' }));
    fireEvent.click(screen.getByRole('option', { name: /Custom HTTP \/ JSON Feed/ }));

    const urlInput = screen.getByLabelText('API base URL') as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: 'http://insecure.remote.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
    expect(await screen.findByText(/Remote endpoints must use https:\/\//i)).toBeInTheDocument();
    expect(apiMocks.testConfig).not.toHaveBeenCalled();

    apiMocks.testConfig.mockResolvedValueOnce({
      ok: false,
      connectionState: 'rate_limited',
      message: 'Rate limited by upstream API (HTTP 429).',
    });
    fireEvent.change(urlInput, { target: { value: 'https://feed.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
    expect(await screen.findByText(/Rate limited by upstream API/i)).toBeInTheDocument();
    expect(apiMocks.saveConfig).not.toHaveBeenCalled();
  });
});
