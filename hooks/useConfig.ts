import { useState, useEffect, useCallback, useRef } from 'react';
import { Config } from '../types';
import { DEFAULT_CONFIG } from '../constants.tsx';
import { apiGet, apiPost } from '../services/apiClient';

const SETTINGS_STORAGE_KEY = 'inzerty_settings_v1';

/**
 * Nastavení aplikace. Zdroj pravdy je backend (`/settings`, tabulka
 * app_config); localStorage je jen cache pro okamžité zobrazení a pro
 * případ nedostupného backendu.
 *
 * Historická příčina „config: null“ na backendu: config se ukládal jen
 * při explicitním uložení v záložce Nastavení a selhání synchronizace
 * se tvářilo jako úspěch. Když backend config nemá, ale lokální cache
 * ano, cache se teď jednorázově migruje na backend.
 */
export const useConfig = () => {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG as Config);
  const [progress, setProgress] = useState('Připraveno ke spuštění.');
  const configRef = useRef(config);
  configRef.current = config;
  const signatureSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persistCache = (nextConfig: Config) => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(nextConfig));
    } catch {
      // cache je volitelná
    }
  };

  const postSettings = useCallback(async (nextConfig: Config) => {
    return apiPost('/settings', {
      ollamaModel: nextConfig.ollamaModel || 'all-minilm:22m',
      config: nextConfig,
    });
  }, []);

  // Načtení: nejdřív cache (okamžité zobrazení), pak backend (zdroj pravdy).
  useEffect(() => {
    let cached: Config | null = null;
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        cached = JSON.parse(raw);
        setConfig((prev) => ({ ...prev, ...cached }));
      }
    } catch {
      // poškozená cache se ignoruje
    }

    // Staré alert tajemství z localStorage odstranit (zdroj pravdy je backend)
    localStorage.removeItem('inzerty_alerts_config_v1');

    const loadServerSettings = async () => {
      try {
        const data = await apiGet('/settings');
        const serverConfig =
          data.config && typeof data.config === 'object' ? data.config : null;
        if (serverConfig) {
          const merged = {
            ...(DEFAULT_CONFIG as Config),
            ...serverConfig,
            ...(typeof data.ollamaModel === 'string' && data.ollamaModel.trim()
              ? { ollamaModel: data.ollamaModel.trim() }
              : {}),
          } as Config;
          setConfig(merged);
          persistCache(merged);
        } else if (cached) {
          // Backend config ještě nemá (nikdy neuloženo z GUI), ale lokální
          // cache ano — migrujeme ji na backend, ať nastavení přežije
          // i změnu prohlížeče a je vidět přes MCP inzerty_settings_get.
          const migrated = { ...(DEFAULT_CONFIG as Config), ...cached } as Config;
          await postSettings(migrated);
          setProgress('Nastavení bylo přeneseno z lokální cache na server.');
        }
      } catch {
        // Backend nedostupný: jede se z cache/defaultů, uložení to ohlásí.
      }
    };
    loadServerSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Uloží nastavení lokálně i na backend. Při selhání synchronizace
   * vyhodí chybu (lokální cache zůstává), aby GUI netvrdilo falešný úspěch.
   */
  const handleSaveSettings = useCallback(
    async (nextConfig: Config) => {
      setConfig(nextConfig);
      persistCache(nextConfig);
      try {
        const payload = await postSettings(nextConfig);
        setProgress(payload.message || 'Nastavení bylo uloženo.');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Neznámá chyba';
        setProgress(`Nastavení uloženo jen lokálně, synchronizace se serverem selhala: ${message}`);
        throw new Error(`Synchronizace nastavení se serverem selhala: ${message}`);
      }
    },
    [postSettings],
  );

  /** Podpis do šablon: okamžitě do configu, na backend s debounce. */
  const saveSignature = useCallback(
    (signature: string) => {
      setConfig((prev) => ({ ...prev, signature }));
      if (signatureSaveTimer.current) clearTimeout(signatureSaveTimer.current);
      signatureSaveTimer.current = setTimeout(() => {
        const next = { ...configRef.current, signature };
        persistCache(next);
        postSettings(next).catch(() => {
          setProgress('Podpis uložen jen lokálně, synchronizace se serverem selhala.');
        });
      }, 800);
    },
    [postSettings],
  );

  const handleClearDatabase = useCallback(async () => {
    try {
      const payload = await apiPost('/database/clear', { confirm: 'SMAZAT' });
      setProgress(payload.message || 'Databáze byla vymazána.');
      return true;
    } catch (e) {
      setProgress(`Chyba při mazání databáze: ${e instanceof Error ? e.message : 'Neznámá chyba'}`);
      return false;
    }
  }, []);

  return {
    config,
    setConfig,
    progress,
    setProgress,
    handleSaveSettings,
    saveSignature,
    handleClearDatabase,
  };
};
