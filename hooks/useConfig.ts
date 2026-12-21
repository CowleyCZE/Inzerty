import { useState, useEffect, useCallback } from 'react';
import { Config } from '../types';
import { DEFAULT_CONFIG } from '../constants.tsx';
import { apiGet, apiPost } from '../services/apiClient';

const SETTINGS_STORAGE_KEY = 'inzerty_settings_v1';

export const useConfig = () => {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG as Config);
  const [alertsConfig, setAlertsConfig] = useState({
    telegramBotToken: '',
    telegramChatId: '',
    emailWebhookUrl: '',
  });
  const [progress, setProgress] = useState('Připraveno ke spuštění.');

  // Load from localStorage on mount
  useEffect(() => {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        setConfig((prev) => ({ ...prev, ...parsed }));
      } catch {}
    }

    // Staré alert tajemství z localStorage odstranit (zdroj pravdy je backend)
    localStorage.removeItem('inzerty_alerts_config_v1');
  }, []);

  // Load from server on mount
  useEffect(() => {
    const loadServerSettings = async () => {
      try {
        const data = await apiGet('/settings');
        setConfig((prev) => ({
          ...prev,
          ...(data.config && typeof data.config === 'object' ? data.config : {}),
          ...(typeof data.ollamaModel === 'string' && data.ollamaModel.trim() ? { ollamaModel: data.ollamaModel.trim() } : {}),
        }));
      } catch {
        // settings endpoint may be unavailable
      }
    };
    loadServerSettings();
  }, []);

  const handleSaveSettings = useCallback(async (nextConfig: Config) => {
    setConfig(nextConfig);
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(nextConfig));

    try {
      const payload = await apiPost('/settings', {
        ollamaModel: nextConfig.ollamaModel || 'all-minilm:22m',
        config: nextConfig,
      });

      setProgress(payload.message || 'Nastavení bylo uloženo.');
    } catch (error) {
      setProgress(`Nastavení lokálně uloženo, ale synchronizace se serverem selhala: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
    }
  }, []);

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
    alertsConfig,
    setAlertsConfig,
    progress,
    setProgress,
    handleSaveSettings,
    handleClearDatabase,
  };
};
