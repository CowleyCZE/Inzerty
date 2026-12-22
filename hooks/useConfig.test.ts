import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConfig } from './useConfig';
import { DEFAULT_CONFIG } from '../constants.tsx';
import { Config } from '../types';

const jsonResponse = (body: unknown, ok = true, status = 200) =>
  Promise.resolve({ ok, status, json: () => Promise.resolve(body) } as Response);

describe('useConfig — backend je zdroj pravdy, localStorage jen cache', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('když backend config nemá (null) a cache ano, migruje cache na backend', async () => {
    const cached = { ...DEFAULT_CONFIG, brand: 'Apple', signature: 'Cowley' };
    localStorage.setItem('inzerty_settings_v1', JSON.stringify(cached));
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ success: true, message: 'ok' });
      return jsonResponse({ success: true, ollamaModel: 'all-minilm:22m', config: null });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useConfig());
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
      expect(posts.length).toBe(1);
    });
    const postBody = JSON.parse(String(fetchMock.mock.calls.find(([, i]) => i?.method === 'POST')?.[1]?.body));
    expect(postBody.config.brand).toBe('Apple');
    expect(postBody.config.signature).toBe('Cowley');
    expect(result.current.config.brand).toBe('Apple');
  });

  it('backend config má přednost před cache a cache se přepíše', async () => {
    localStorage.setItem('inzerty_settings_v1', JSON.stringify({ ...DEFAULT_CONFIG, brand: 'Huawei' }));
    vi.stubGlobal('fetch', vi.fn(() =>
      jsonResponse({
        success: true,
        ollamaModel: 'all-minilm:22m',
        config: { ...DEFAULT_CONFIG, brand: 'Xiaomi', signature: 'Z backendu' },
      }),
    ));

    const { result } = renderHook(() => useConfig());
    await waitFor(() => expect(result.current.config.brand).toBe('Xiaomi'));
    expect(result.current.config.signature).toBe('Z backendu');
    expect(JSON.parse(localStorage.getItem('inzerty_settings_v1') || '{}').brand).toBe('Xiaomi');
  });

  it('selhání synchronizace při uložení vyhodí chybu místo falešného úspěchu', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ message: 'boom' }, false, 500);
      return jsonResponse({ success: true, ollamaModel: 'all-minilm:22m', config: { ...DEFAULT_CONFIG } });
    }));

    const { result } = renderHook(() => useConfig());
    await waitFor(() => expect(result.current.config.brand).toBe(DEFAULT_CONFIG.brand));
    await act(async () => {
      await expect(
        result.current.handleSaveSettings({ ...DEFAULT_CONFIG, brand: 'Nokia' } as Config),
      ).rejects.toThrow(/Synchronizace nastavení se serverem selhala/);
    });
    // Lokální cache přesto drží nové nastavení pro případ výpadku.
    expect(JSON.parse(localStorage.getItem('inzerty_settings_v1') || '{}').brand).toBe('Nokia');
  });
});
