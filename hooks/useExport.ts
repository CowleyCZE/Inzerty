import { useEffect, useState } from 'react';
import { MatchItem, MatchMeta } from '../types';
import { apiFetch } from '../services/apiClient';

interface UseExportOptions {
  filteredMatches: MatchItem[];
  metaByMatch: Record<string, MatchMeta>;
  defaultMeta: () => MatchMeta;
  getMatchKey: (offer: any, demand: any) => string;
}

export const useExport = ({ filteredMatches, metaByMatch, defaultMeta, getMatchKey }: UseExportOptions) => {
  const STORAGE_KEY = 'inzerty_sheets_config_v1';
  // apiKey/webhookUrl nemají žádnou předvyplněnou hodnotu: plní se jen
  // z backend nastavení (maskovaně) nebo ručním zadáním v GUI a nikdy
  // se neukládají do localStorage.
  const [sheetsConfig, setSheetsConfig] = useState({
    apiKey: '',
    spreadsheetId: '',
    sheetName: 'Arbitráže',
    webhookUrl: '',
    useWebhook: false,
  });
  const [showSheetsConfig, setShowSheetsConfig] = useState(false);
  const [exportStatus, setExportStatus] = useState<string>('');
  const [exportSyncState, setExportSyncState] = useState<'idle' | 'synced' | 'cached' | 'error'>('idle');

  useEffect(() => {
    try {
      const cached = localStorage.getItem(STORAGE_KEY);
      if (cached) {
        // Tajemství z případné staré cache nikdy nepřebírat ani nedržet:
        // apiKey/webhookUrl patří jen do backend nastavení.
        const { apiKey: _cachedApiKey, webhookUrl: _cachedWebhookUrl, ...safeCached } = JSON.parse(cached);
        setSheetsConfig((prev) => ({ ...prev, ...safeCached }));
        if (_cachedApiKey || _cachedWebhookUrl) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(safeCached));
        }
        setExportSyncState('cached');
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const loadConfig = async () => {
      try {
        const res = await apiFetch('/export/sheets/config');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setSheetsConfig((prev) => {
          const next = { ...prev, ...data.config };
          localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...next, apiKey: '', webhookUrl: '' }));
          return next;
        });
        setExportSyncState('synced');
      } catch {
        setExportSyncState('cached');
        setExportStatus('⚠️ Používám lokální cache export konfigurace');
      }
    };
    loadConfig();
  }, []);

  const exportCsv = async () => {
    const payload = filteredMatches.map((m) => {
      const matchKey = getMatchKey(m.offer, m.demand);
      const meta = metaByMatch[matchKey] || defaultMeta();
      return {
        matchKey,
        offerTitle: m.offer.title,
        demandTitle: m.demand.title,
        profit: m.arbitrageScore || 0,
        opportunity: m.realOpportunityScore || 0,
        offerPrice: m.offer.price,
        demandPrice: m.demand.price,
        offerLocation: m.offer.location || '',
        demandLocation: m.demand.location || '',
        offerUrl: m.offer.link || m.offer.url,
        demandUrl: m.demand.link || m.demand.url,
        status: meta.status,
        priority: meta.priority,
        note: meta.note,
        lastActionAt: meta.lastActionAt,
        followUpAt: meta.followUpAt,
        resolved: meta.resolved,
        brand: m.offer.brand || '',
      };
    });

    const res = await apiFetch('/export/csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: payload }),
    });
    const data = await res.json();
    if (!data.csv) {
      setExportStatus('⚠️ Žádná data k exportu');
      return;
    }
    const blob = new Blob([data.csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inzerty-export-${new Date().toISOString().slice(0, 10)}-${data.count}zaraz.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExportStatus(`✅ Exportováno ${data.count} zápasů do CSV`);
    setExportSyncState('synced');
    setTimeout(() => setExportStatus(''), 3000);
  };

  const saveSheetsConfig = async () => {
    try {
      const res = await apiFetch('/export/sheets/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sheetsConfig),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const next = { ...sheetsConfig, ...data.config };
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...next, apiKey: '', webhookUrl: '' }));
      setSheetsConfig(next);
      setExportSyncState('synced');
      setExportStatus('✅ Export konfigurace uložena');
      setTimeout(() => setExportStatus(''), 3000);
    } catch (error) {
      setExportSyncState('error');
      setExportStatus(`❌ Uložení export konfigurace selhalo: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
      setTimeout(() => setExportStatus(''), 5000);
    }
  };

  const exportToGoogleSheets = async (useWebhook = false) => {
    const payload = filteredMatches.map((m) => {
      const matchKey = getMatchKey(m.offer, m.demand);
      const meta = metaByMatch[matchKey] || defaultMeta();
      return {
        matchKey,
        offerTitle: m.offer.title,
        demandTitle: m.demand.title,
        profit: m.arbitrageScore || 0,
        opportunity: m.realOpportunityScore || 0,
        offerPrice: m.offer.price,
        demandPrice: m.demand.price,
        offerLocation: m.offer.location || '',
        demandLocation: m.demand.location || '',
        offerUrl: m.offer.link || m.offer.url,
        demandUrl: m.demand.link || m.demand.url,
        status: meta.status,
        priority: meta.priority,
        note: meta.note,
        followUpAt: meta.followUpAt,
        resolved: meta.resolved,
      };
    });

    try {
      const endpoint = useWebhook ? '/export/sheets/webhook' : '/export/sheets';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          rows: payload,
          webhookUrl: useWebhook ? sheetsConfig.webhookUrl : undefined,
          spreadsheetId: sheetsConfig.spreadsheetId,
          sheetName: sheetsConfig.sheetName,
          apiKey: sheetsConfig.apiKey,
        }),
      });
      
      if (!res.ok) throw new Error('Export failed');
      const data = await res.json();
      
      setExportStatus(`✅ Exportováno ${data.updatedRows || payload.length} řádků do Google Sheets`);
      setExportSyncState('synced');
      setTimeout(() => setExportStatus(''), 5000);
    } catch (error) {
      setExportSyncState('error');
      setExportStatus(`❌ Export selhal: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
      setTimeout(() => setExportStatus(''), 5000);
    }
  };

  return {
    sheetsConfig,
    setSheetsConfig,
    showSheetsConfig,
    setShowSheetsConfig,
    exportStatus,
    exportSyncState,
    setExportStatus,
    exportCsv,
    saveSheetsConfig,
    exportToGoogleSheets,
  };
};
