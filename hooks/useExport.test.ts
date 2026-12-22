import { renderHook, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useExport } from './useExport';

vi.mock('../services/apiClient', () => ({
  apiFetch: vi.fn(async () => ({
    ok: true,
    json: async () => ({
      config: { apiKey: '', spreadsheetId: 'sheet-1', sheetName: 'Arbitráže', webhookUrl: '', useWebhook: false },
    }),
  })),
}));

const options = {
  filteredMatches: [],
  metaByMatch: {},
  defaultMeta: () => ({}) as any,
  getMatchKey: (offer: any, demand: any) => `${offer.id}__${demand.id}`,
};

describe('useExport', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('apiKey nemá předvyplněnou hodnotu', async () => {
    const { result } = renderHook(() => useExport(options));
    expect(result.current.sheetsConfig.apiKey).toBe('');
    await waitFor(() => expect(result.current.exportSyncState).toBe('synced'));
    expect(result.current.sheetsConfig.apiKey).toBe('');
    expect(result.current.sheetsConfig.spreadsheetId).toBe('sheet-1');
  });

  it('tajemství ze staré localStorage cache nepřebírá a cache vyčistí', async () => {
    localStorage.setItem('inzerty_sheets_config_v1', JSON.stringify({
      apiKey: 'stary-testovaci-klic',
      webhookUrl: 'https://example.cz/webhook',
      spreadsheetId: 'sheet-cache',
      sheetName: 'List',
      useWebhook: true,
    }));
    const { result } = renderHook(() => useExport(options));
    // Hned po načtení cache nesmí být tajemství ve stavu.
    expect(result.current.sheetsConfig.apiKey).toBe('');
    expect(result.current.sheetsConfig.webhookUrl).toBe('');
    const cached = JSON.parse(localStorage.getItem('inzerty_sheets_config_v1') || '{}');
    expect(cached.apiKey).toBeUndefined();
    expect(cached.webhookUrl).toBeUndefined();
    await waitFor(() => expect(result.current.exportSyncState).toBe('synced'));
  });
});
