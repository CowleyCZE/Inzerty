import type { Request, Response } from 'express';
import {
  getAllDealStates,
  getDealPipeline,
  getDealState,
} from '../database.js';
import { queryAll } from '../utils/index.js';
import { badRequest, DEAL_STATES, isEnum } from '../utils/validation.js';
import { setDealStateWithAutoFollowup } from '../services/deal-followup.service.js';

export const normalizeDealState = (row: any) => ({
  matchKey: row.match_key,
  state: row.state,
  previousState: row.previous_state || undefined,
  stateChangedAt: row.state_changed_at,
  lastContactAt: row.last_contact_at || undefined,
  lastFollowupAt: row.last_followup_at || undefined,
  followupCount: Number(row.followup_count || 0),
  autoFollowupEnabled: !!row.auto_followup_enabled,
});

// Deska obchodů: stejná definice aktivní shody jako pipeline
// (meta status != 'stale', resolved = 0; terminální stavy zůstávají).
export const getDealsBoard = async (): Promise<any[]> => {
  return queryAll<any>(
    `SELECT
       ds.*,
       m.offer_id,
       m.demand_id,
       a1.title as offer_title,
       a1.price as offer_price,
       a2.title as demand_title,
       a2.price as demand_price,
       (CAST(COALESCE(a2.price_value, 0) AS REAL) - CAST(COALESCE(a1.price_value, 0) AS REAL)) as arbitrage_score
     FROM deal_states ds
     LEFT JOIN matches m ON EXISTS (SELECT 1 FROM ads x1 JOIN ads x2 ON x2.id = m.demand_id WHERE x1.id = m.offer_id AND ((COALESCE(x1.url,x1.id) || '__' || COALESCE(x2.url,x2.id)) = ds.match_key OR (m.offer_id || '__' || m.demand_id) = ds.match_key))
     LEFT JOIN ads a1 ON a1.id = m.offer_id
     LEFT JOIN ads a2 ON a2.id = m.demand_id
     LEFT JOIN match_meta mm ON mm.match_key = ds.match_key
     WHERE COALESCE(mm.status, 'new') <> 'stale'
       AND (COALESCE(mm.resolved, 0) = 0 OR ds.state IN ('completed', 'cancelled'))
     ORDER BY ds.state_changed_at DESC`,
    [],
    `SELECT
       ds.*,
       m.offer_id,
       m.demand_id,
       a1.title as offer_title,
       a1.price as offer_price,
       a2.title as demand_title,
       a2.price as demand_price,
       (CAST(COALESCE(a2.price_value, 0) AS REAL) - CAST(COALESCE(a1.price_value, 0) AS REAL)) as arbitrage_score
     FROM deal_states ds
     LEFT JOIN matches m ON EXISTS (SELECT 1 FROM ads x1 JOIN ads x2 ON x2.id = m.demand_id WHERE x1.id = m.offer_id AND ((COALESCE(x1.url,x1.id) || '__' || COALESCE(x2.url,x2.id)) = ds.match_key OR (m.offer_id || '__' || m.demand_id) = ds.match_key))
     LEFT JOIN ads a1 ON a1.id = m.offer_id
     LEFT JOIN ads a2 ON a2.id = m.demand_id
     LEFT JOIN match_meta mm ON mm.match_key = ds.match_key
     WHERE COALESCE(mm.status, 'new') <> 'stale'
       AND (COALESCE(mm.resolved, false) = false OR ds.state IN ('completed', 'cancelled'))
     ORDER BY ds.state_changed_at DESC`,
    [],
  );
};

export const pipeline = async (_req: Request, res: Response): Promise<void> => {
  const pipeline = await getDealPipeline();
  const allStates = await getAllDealStates();
  res.json({ pipeline: pipeline.map((item) => ({
    state: item.state,
    count: item.count,
    contacted_count: item.contactedCount,
    avg_hours_since_contact: item.avgDaysInState ? item.avgDaysInState * 24 : 0,
  })), allStates: allStates.map(normalizeDealState) });
};

export const pipelineBoard = async (_req: Request, res: Response): Promise<void> => {
  const pipeline = await getDealPipeline();
  const deals = await getDealsBoard();
  res.json({
    pipeline: pipeline.map((item) => ({
      state: item.state,
      count: item.count,
      contacted_count: item.contactedCount,
      avg_hours_since_contact: item.avgDaysInState ? item.avgDaysInState * 24 : 0,
    })),
    deals: deals.map(normalizeDealBoardRow),
  });
};

export const overview = async (_req: Request, res: Response): Promise<void> => {
  const pipeline = await getDealPipeline();
  const allStates = await getAllDealStates();
  const recentConversations = await queryAll<any>(
    `SELECT * FROM conversations ORDER BY sent_at DESC LIMIT 25`,
    [],
    `SELECT * FROM conversations ORDER BY sent_at DESC LIMIT 25`,
    [],
  );
  const stalledDeals = allStates.filter((row) => row.state === 'stalled').slice(0, 10).map(normalizeDealState);

  res.json({
    pipeline: pipeline.map((item) => ({
      state: item.state,
      count: item.count,
      contacted_count: item.contactedCount,
      avg_hours_since_contact: item.avgDaysInState ? item.avgDaysInState * 24 : 0,
    })),
    allStates: allStates.map(normalizeDealState),
    recentConversations,
    stalledDeals,
  });
};

export const normalizeDealBoardRow = (row: any) => ({
  matchKey: row.match_key,
  state: row.state,
  stateChangedAt: row.state_changed_at,
  lastContactAt: row.last_contact_at || undefined,
  followupCount: Number(row.followup_count || 0),
  offer: row.offer_id ? { title: row.offer_title, price: row.offer_price } : undefined,
  demand: row.demand_id ? { title: row.demand_title, price: row.demand_price } : undefined,
  arbitrageScore: Number(row.arbitrage_score || 0),
});

export const getState = async (req: Request, res: Response): Promise<void> => {
  const state = await getDealState(req.params.matchKey);
  if (!state) { res.status(404).json({ success: false, message: 'Stav obchodu nenalezen.', state: null }); return; }
  res.json({ state: normalizeDealState(state) });
};

export const updateState = async (req: Request, res: Response): Promise<void> => {
  const matchKey = req.params.matchKey;
  const newState = req.body?.state;
  if (!isEnum(newState, DEAL_STATES)) {
    badRequest(res, `state musí být ${DEAL_STATES.join('|')}`);
    return;
  }
  // Při 'contacted' vznikne automatický follow-up +2 dny (bod E).
  const { state, autoFollowup } = await setDealStateWithAutoFollowup(matchKey, newState);
  res.json({
    state: state ? normalizeDealState(state) : null,
    followUpCreated: autoFollowup.created,
    autoFollowup,
  });
};
