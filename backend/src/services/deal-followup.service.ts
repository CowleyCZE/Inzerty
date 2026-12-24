/**
 * Automatický follow-up po kontaktování (dávka 3, bod E).
 *
 * Sdílená cesta pro REST POST /deals/:matchKey/state i MCP
 * inzerty_deals_set_state: při přepnutí na 'contacted' vznikne
 * follow-up se splatností +2 dny, jen když pro shodu žádný otevřený
 * follow-up neexistuje (idempotentní, nic se nemaže).
 *
 * Follow-upy žijí v kódu na dvou místech a obě se musí shodovat:
 * - followup_schedule (akce remind/snooze/claim/complete),
 * - match_meta.follow_up_at/follow_up_state (seznam/souhrn follow-upů,
 *   GUI kalendář).
 * Nový follow-up se proto zapisuje do obou a otevřený se hledá v obou.
 */
import {
  getDealState, initDealState, saveMatchMeta, scheduleFollowup, updateDealState,
  type DealState,
} from '../database.js';
import { queryAll } from '../utils/db-helpers.js';

export const AUTO_FOLLOWUP_DELAY_DAYS = 2;

export interface AutoFollowupResult {
  created: boolean;
  /** ISO splatnost nového, resp. existujícího otevřeného follow-upu. */
  scheduledAt: string | null;
  reason: 'created' | 'open_followup_exists' | 'state_not_contacted';
}

interface OpenFollowup {
  scheduledAt: string | null;
}

/** Otevřený follow-up = pending/claimed v schedule, nebo follow_up_at v meta (stav != done). */
const findOpenFollowup = async (matchKey: string): Promise<OpenFollowup | null> => {
  const scheduleRows = await queryAll<any>(
    `SELECT scheduled_at FROM followup_schedule
     WHERE match_key = ? AND status IN ('pending', 'claimed')
     ORDER BY scheduled_at ASC LIMIT 1`,
    [matchKey],
    `SELECT scheduled_at FROM followup_schedule
     WHERE match_key = $1 AND status IN ('pending', 'claimed')
     ORDER BY scheduled_at ASC LIMIT 1`,
    [matchKey],
  );
  if (scheduleRows.length > 0) {
    const at = scheduleRows[0].scheduled_at;
    return { scheduledAt: at instanceof Date ? at.toISOString() : (at ?? null) };
  }
  const metaRows = await queryAll<any>(
    `SELECT follow_up_at, follow_up_state FROM match_meta WHERE match_key = ? LIMIT 1`,
    [matchKey],
    `SELECT follow_up_at, follow_up_state FROM match_meta WHERE match_key = $1 LIMIT 1`,
    [matchKey],
  );
  const meta = metaRows[0];
  if (
    meta?.follow_up_at &&
    String(meta.follow_up_at).trim() !== '' &&
    meta.follow_up_state !== 'done'
  ) {
    return { scheduledAt: String(meta.follow_up_at) };
  }
  return null;
};

/**
 * Zajistí follow-up +2 dny pro kontaktovanou shodu. Opakované volání
 * (vč. opakovaného přepnutí na 'contacted') další follow-up nevytvoří,
 * dokud je předchozí otevřený.
 */
export const ensureAutoFollowup = async (
  matchKey: string,
  now: Date = new Date(),
): Promise<AutoFollowupResult> => {
  const open = await findOpenFollowup(matchKey);
  if (open) {
    return { created: false, scheduledAt: open.scheduledAt, reason: 'open_followup_exists' };
  }
  const scheduledAt = new Date(
    now.getTime() + AUTO_FOLLOWUP_DELAY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  await scheduleFollowup({
    matchKey,
    scheduledAt,
    templateType: 'gentle_reminder',
    channel: 'bazos',
    isAiGenerated: false,
  });
  await saveMatchMeta({ matchKey, followUpAt: scheduledAt, followUpState: 'waiting' });
  return { created: true, scheduledAt, reason: 'created' };
};

/**
 * Nastaví stav obchodu (jako dosud: meta + init + update) a pro
 * 'contacted' navíc zajistí automatický follow-up.
 */
export const setDealStateWithAutoFollowup = async (
  matchKey: string,
  state: DealState,
): Promise<{ state: Awaited<ReturnType<typeof getDealState>>; autoFollowup: AutoFollowupResult }> => {
  await saveMatchMeta({ matchKey });
  await initDealState(matchKey);
  await updateDealState(matchKey, state);
  const autoFollowup: AutoFollowupResult = state === 'contacted'
    ? await ensureAutoFollowup(matchKey)
    : { created: false, scheduledAt: null, reason: 'state_not_contacted' };
  return { state: await getDealState(matchKey), autoFollowup };
};
