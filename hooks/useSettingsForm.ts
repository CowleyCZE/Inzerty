import { useState, useEffect, useMemo } from 'react';
import { Config } from '../types';

interface UseSettingsFormOptions {
  config: Config;
  onSave: (nextConfig: Config) => Promise<void>;
  onClearDatabase: () => Promise<void>;
}

// Staré localStorage klíče: jen jednorázová migrace do backend configu,
// po úspěšném uložení se mažou. Tajemství (postgres URL, proxy pool)
// se nikdy neukládají — žijí jen v backend/.env.
const LEGACY_KEYS = [
  'inzerty_signature_v1',
  'inzerty_use_postgres',
  'inzerty_ollama_url',
  'inzerty_use_proxy',
  'inzerty_postgres_url',
  'inzerty_proxy_pool',
];

export const useSettingsForm = ({ config, onSave, onClearDatabase }: UseSettingsFormOptions) => {
  const [draft, setDraft] = useState<Config>(config);
  const [signature, setSignature] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isClearingDb, setIsClearingDb] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  // DB/Proxy volby pro .env snippet (bez tajemství, perzistentně v configu)
  const [usePostgres, setUsePostgres] = useState(false);
  const [postgresUrl, setPostgresUrl] = useState('postgresql://postgres@localhost:5432/inzerty');
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [useProxy, setUseProxy] = useState(false);
  const [proxyPool, setProxyPool] = useState('');

  useEffect(() => {
    setDraft(config);

    // Zdroj pravdy je backend config; staré localStorage hodnoty slouží
    // jen jako migrace, dokud nejsou v configu.
    const legacy = (key: string) => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    };
    setSignature(config.signature ?? legacy('inzerty_signature_v1') ?? '');
    setUsePostgres(config.envPrefs?.usePostgres ?? legacy('inzerty_use_postgres') === 'true');
    setOllamaUrl(config.envPrefs?.ollamaUrl ?? legacy('inzerty_ollama_url') ?? 'http://localhost:11434');
    setUseProxy(config.envPrefs?.useProxy ?? legacy('inzerty_use_proxy') === 'true');
  }, [config]);

  const handleSave = async () => {
    setIsSaving(true);
    setStatusMessage('');
    try {
      await onSave({
        ...draft,
        signature,
        envPrefs: { usePostgres, ollamaUrl, useProxy },
      });
      // Migrace dokončena: staré klíče už nejsou potřeba.
      LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
      setStatusMessage('🎯 Nastavení bylo úspěšně uloženo na server.');
      setTimeout(() => setStatusMessage(''), 3000);
    } catch (error) {
      setStatusMessage(
        `⚠️ Uloženo jen lokálně, server nedostupný: ${error instanceof Error ? error.message : 'Neznámá chyba'}`,
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearDb = async () => {
    const confirmed = window.confirm('Opravdu chcete vymazat databázi? Tato akce je nevratná.');
    if (!confirmed) return;

    setIsClearingDb(true);
    setStatusMessage('');
    try {
      await onClearDatabase();
      setStatusMessage('🗑️ Databáze byla vymazána.');
      setTimeout(() => setStatusMessage(''), 3000);
    } catch (error) {
      setStatusMessage(`❌ Mazání selhalo: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
    } finally {
      setIsClearingDb(false);
    }
  };

  const envSnippet = useMemo(() => {
    const lines = [
      `OLLAMA_URL=${ollamaUrl}`,
      `OLLAMA_MODEL=${draft.ollamaModel || 'all-minilm:22m'}`,
      usePostgres ? 'DB_CLIENT=postgres' : 'DB_CLIENT=sqlite',
      usePostgres ? `DATABASE_URL=${postgresUrl}` : '# DATABASE_URL (jen pro PostgreSQL)',
      useProxy ? `SCRAPER_PROXY_URLS=${proxyPool}` : '# SCRAPER_PROXY_URLS (volitelné)',
    ];
    return lines.join('\n');
  }, [draft.ollamaModel, usePostgres, useProxy, ollamaUrl, postgresUrl, proxyPool]);

  return {
    draft,
    setDraft,
    signature,
    setSignature,
    isSaving,
    isClearingDb,
    statusMessage,
    usePostgres,
    setUsePostgres,
    postgresUrl,
    setPostgresUrl,
    ollamaUrl,
    setOllamaUrl,
    useProxy,
    setUseProxy,
    proxyPool,
    setProxyPool,
    envSnippet,
    handleSave,
    handleClearDb,
  };
};
