import { useState, useEffect } from 'react';
import { MatchMeta, MatchStatus, MatchPriority, DueDiligenceChecklist } from '../types';
import { apiGet, apiPost } from '../services/apiClient';

const STORAGE_KEY = 'inzerty_match_meta_v2';

export const defaultMeta = (): MatchMeta => ({
  status: 'new',
  note: '',
  priority: 'medium',
  lastActionAt: new Date().toISOString(),
  resolved: false,
  followUpAt: '',
  followUpState: 'none',
  checklist: {
    imeiVerified: false,
    batteryHealthChecked: false,
    displayChecked: false,
    accessoriesChecked: false,
    warrantyProofChecked: false,
  },
});

export const useMatchMeta = () => {
  const [metaByMatch, setMetaByMatch] = useState<Record<string, MatchMeta>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setMetaByMatch(JSON.parse(raw));
    } catch { /* cache je volitelná */ }
    // Backend je zdroj pravdy; cache jen pro okamžité zobrazení
    apiGet('/match-meta?limit=1000')
      .then((data) => {
        if (Array.isArray(data.items)) {
          const byKey: Record<string, MatchMeta> = {};
          for (const item of data.items) byKey[item.matchKey] = { ...defaultMeta(), ...item };
          setMetaByMatch(byKey);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(metaByMatch));
  }, [metaByMatch]);

  const updateMatchMeta = async (matchKey: string, patch: Partial<MatchMeta>) => {
    const next = {
      ...defaultMeta(),
      ...(metaByMatch[matchKey] || {}),
      ...patch,
      lastActionAt: new Date().toISOString(),
    };
    
    setMetaByMatch((prev) => ({ ...prev, [matchKey]: next }));
    
    try {
      await apiPost('/match-meta', { matchKey, ...next });
    } catch (e) {
      console.warn('Sync s backendem selhal', e);
    }
  };

  const updateStatus = (matchKey: string, status: MatchStatus) =>
    updateMatchMeta(matchKey, { status });

  const updatePriority = (matchKey: string, priority: MatchPriority) =>
    updateMatchMeta(matchKey, { priority });

  const updateChecklist = (matchKey: string, checklist: Partial<DueDiligenceChecklist>) =>
    updateMatchMeta(matchKey, { 
      checklist: { ...(metaByMatch[matchKey]?.checklist || defaultMeta().checklist), ...checklist } 
    });

  const toggleResolved = (matchKey: string) =>
    updateMatchMeta(matchKey, { resolved: !metaByMatch[matchKey]?.resolved });

  return {
    metaByMatch,
    updateMatchMeta,
    updateStatus,
    updatePriority,
    updateChecklist,
    toggleResolved,
  };
};
