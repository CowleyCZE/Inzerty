import { useState, useEffect } from 'react';
import { MatchItem } from '../types';
import { apiFetch } from '../services/apiClient';

const ALERTS_KEY = 'inzerty_alerts_config_v1';

export const useAlertsConfig = () => {
  const [alertsConfig, setAlertsConfig] = useState({
    telegramBotToken: '',
    telegramChatId: '',
    emailWebhookUrl: '',
    discordWebhookUrl: '',
    minProfit: 1500,
    minScore: 70,
    enabled: false,
    autoSendAfterCompare: true,
  });
  const [showAlertsConfig, setShowAlertsConfig] = useState(false);
  const [alertsStatus, setAlertsStatus] = useState<string>('');
  const [alertsSyncState, setAlertsSyncState] = useState<'idle' | 'synced' | 'cached' | 'error'>('idle');

  const persistCache = (nextConfig: typeof alertsConfig) => {
    try {
      const { telegramBotToken, emailWebhookUrl, discordWebhookUrl, ...safe } = nextConfig;
      localStorage.setItem(ALERTS_KEY, JSON.stringify(safe));
    } catch {
      // Ignore cache failures
    }
  };

  useEffect(() => {
    try {
      const alertRaw = localStorage.getItem(ALERTS_KEY);
      if (alertRaw) {
        setAlertsConfig(JSON.parse(alertRaw));
        setAlertsSyncState('cached');
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    const loadAlertsConfig = async () => {
      try {
        const res = await apiFetch('/alerts/config');
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        setAlertsConfig((prev) => {
          const next = { ...prev, ...data.config };
          persistCache(next);
          return next;
        });
        setAlertsSyncState('synced');
      } catch {
        setAlertsSyncState('cached');
        setAlertsStatus('⚠️ Používám lokální cache alert configu');
      }
    };
    loadAlertsConfig();
  }, []);

  const sendTopAlerts = async (filteredMatches: MatchItem[]) => {
    setAlertsStatus('Odesílám alerty...');
    try {
      await apiFetch('/alerts/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          ...alertsConfig, 
          matches: filteredMatches,
        }),
      });
      setAlertsStatus('✅ Alerty úspěšně odeslány!');
      setAlertsSyncState('synced');
      setTimeout(() => setAlertsStatus(''), 3000);
    } catch (error) {
      setAlertsSyncState('error');
      setAlertsStatus(`❌ Chyba: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
      setTimeout(() => setAlertsStatus(''), 5000);
    }
  };

  const saveAlertsConfig = async () => {
    try {
      const res = await apiFetch('/alerts/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(alertsConfig),
      });
      if (res.ok) {
        persistCache(alertsConfig);
        setAlertsStatus('✅ Konfigurace uložena!');
        setAlertsSyncState('synced');
        setTimeout(() => setAlertsStatus(''), 3000);
      }
    } catch (error) {
      setAlertsSyncState('error');
      setAlertsStatus(`❌ Chyba: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
      setTimeout(() => setAlertsStatus(''), 5000);
    }
  };

  const testAlerts = async () => {
    setAlertsStatus('Posílám testovací alert...');
    try {
      const res = await apiFetch('/alerts/test', { method: 'POST' });
      if (res.ok) {
        setAlertsStatus('✅ Testovací alert odeslán!');
        setAlertsSyncState('synced');
        setTimeout(() => setAlertsStatus(''), 3000);
      } else {
        setAlertsStatus('❌ Test selhal');
        setTimeout(() => setAlertsStatus(''), 5000);
      }
    } catch (error) {
      setAlertsSyncState('error');
      setAlertsStatus(`❌ Chyba: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
      setTimeout(() => setAlertsStatus(''), 5000);
    }
  };

  return {
    alertsConfig,
    setAlertsConfig,
    showAlertsConfig,
    setShowAlertsConfig,
    alertsStatus,
    setAlertsStatus,
    alertsSyncState,
    sendTopAlerts,
    saveAlertsConfig,
    testAlerts,
  };
};
