import type { Request, Response } from 'express';
import {
  initDealState,
  saveFraudAnalysis,
  saveFraudFlag,
  saveMatchMeta,
  saveNegotiation,
} from '../database.js';
import { updateDealState } from '../database.js';
import { generateICal, saveCalendarEvent } from '../database.js';
import { analyzeFraud, calculatePriorityScore, suggestMeetingPlaces } from '../services/index.js';
import { checkOllamaStatus } from '../utils/index.js';
import { wsService } from '../websocket.js';

const parsePrice = (value: any): number => {
  if (typeof value === 'number') return value;
  if (!value) return 0;
  const match = String(value).replace(/\s/g, '').match(/(\d+(?:[.,]\d+)?)/);
  return match ? Number(match[1].replace(',', '.')) : 0;
};

const safeMatch = (match: any): any => ({
  offer: {
    title: match?.offer?.title || '',
    price: match?.offer?.price || match?.offer?.price_value || 0,
    description: match?.offer?.description || '',
    location: match?.offer?.location || '',
    url: match?.offer?.url || '',
    date_posted: match?.offer?.date_posted || '',
  },
  demand: {
    title: match?.demand?.title || '',
    price: match?.demand?.price || match?.demand?.price_value || 0,
    description: match?.demand?.description || '',
    location: match?.demand?.location || '',
    url: match?.demand?.url || '',
    date_posted: match?.demand?.date_posted || '',
  },
  arbitrageScore: parsePrice(match?.arbitrageScore || 0),
  similarityScore: parsePrice(match?.similarityScore || match?.similarity || 0),
});

const stepRunner = async <T>(step: string, fn: () => Promise<T>): Promise<{
  step: string;
  success: boolean;
  message: string;
  durationMs: number;
  data?: T;
  error?: string;
}> => {
  const startedAt = Date.now();
  try {
    const data = await fn();
    const message = data && typeof data === 'object' && 'message' in (data as any)
      ? String((data as any).message)
      : 'OK';
    return {
      step,
      success: true,
      message,
      durationMs: Date.now() - startedAt,
      data,
    };
  } catch (error) {
    return {
      step,
      success: false,
      message: error instanceof Error ? error.message : 'Unknown error',
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

export const runAutomationPipeline = async (body: any, options: { dryRun?: boolean } = {}): Promise<any> => {
  const dryRun = !!options.dryRun;
  const matchKey = String(body?.matchKey || '');
  const match = safeMatch(body?.match || {});

  if (matchKey && !dryRun) {
    await saveMatchMeta({
      matchKey,
      status: 'new',
      priority: 'medium',
      note: 'Autonomous pipeline started',
    });
    await initDealState(matchKey);
  }

  const aiStatus = await checkOllamaStatus().catch(() => null);

  const results = [];
  results.push(await stepRunner('priority', async () => {
    if (!match.offer.title || !match.demand.title) {
      throw new Error('Missing match payload');
    }
    const score = await calculatePriorityScore({
      offer: match.offer,
      demand: match.demand,
      similarityScore: match.similarityScore,
      arbitrageScore: match.arbitrageScore,
    });
    if (matchKey && !dryRun) {
      await saveMatchMeta({
        matchKey,
        status: 'new',
        priority: score.recommendation === 'prioritize' ? 'high' : score.recommendation === 'skip' ? 'low' : 'medium',
        note: score.reasoning,
      });
      await updateDealState(matchKey, score.recommendation === 'prioritize' ? 'negotiating' : 'contacted');
    }
    return { message: score.reasoning, score };
  }));

  results.push(await stepRunner('fraud', async () => {
    const analysis = await analyzeFraud(match);
    if (matchKey && !dryRun) {
      await saveFraudAnalysis(
        matchKey,
        match.offer.url,
        match.demand.url,
        analysis.riskLevel,
        analysis.riskScore,
        analysis.flags,
        analysis.recommendation,
      );
      if (analysis.riskScore >= 50) {
        await saveFraudFlag({
          adUrl: match.offer.url || match.demand.url,
          adTitle: match.offer.title || match.demand.title || matchKey,
          riskLevel: analysis.riskLevel,
          riskScore: analysis.riskScore,
          flags: analysis.flags,
        });
      }
    }
    return { message: analysis.recommendation, analysis };
  }));

  results.push(await stepRunner('negotiation', async () => {
    const recommendedOffer = Math.max(parsePrice(match.offer.price_value || match.offer.price), Math.round((parsePrice(match.offer.price_value || match.offer.price) + parsePrice(match.demand.price_value || match.demand.price)) / 2));
    const status = recommendedOffer >= parsePrice(match.demand.price_value || match.demand.price) ? 'rejected' : 'pending';
    if (matchKey && !dryRun) {
      await saveNegotiation({
        matchKey,
        offerPrice: Number(match.offer.price_value || 0),
        counterPrice: recommendedOffer,
        finalPrice: status === 'rejected' ? undefined : recommendedOffer,
        status: status as any,
        aiSuggested: true,
      });
    }
    return {
      message: status === 'rejected' ? 'Offer is above demand price' : 'Suggested counter-offer prepared',
      action: status === 'rejected' ? 'reject' : 'counter',
      counterPrice: recommendedOffer,
    };
  }));

  results.push(await stepRunner('meeting', async () => {
    const suggestions = await suggestMeetingPlaces(match.offer.location, match.demand.location);
    const chosen = suggestions.suggestions[0];
    if (!chosen) {
      return { message: 'No meeting suggestions available', suggestions: [] };
    }

    if (matchKey && !dryRun) {
      const startAt = new Date();
      startAt.setDate(startAt.getDate() + 1);
      startAt.setHours(11, 0, 0, 0);
      const endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
      const event = {
        matchKey,
        eventType: 'meeting' as const,
        title: `Předání - ${chosen.place}`,
        description: chosen.reasoning,
        location: chosen.place,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        reminderMinutes: 30,
        status: 'scheduled' as const,
        icalData: '',
      };
      event.icalData = generateICal(event);
      await saveCalendarEvent(event);
      await updateDealState(matchKey, 'meeting_scheduled');
      return { message: `Meeting planned at ${chosen.place}`, suggestions: suggestions.suggestions, event };
    }
    return { message: 'Meeting suggestions generated', ...suggestions };
  }));

  results.push(await stepRunner('export_notify', async () => {
    if (matchKey && !dryRun) {
      wsService.broadcast({
        type: 'match_updated',
        title: 'Autonomous pipeline completed',
        message: `Match ${matchKey} processed`,
        timestamp: new Date().toISOString(),
        priority: 'medium',
        data: { matchKey, aiStatus },
      });
    }
    return { message: 'Notifications broadcast', notified: true, ai: aiStatus };
  }));

  return {
    dryRun,
    ai: {
      ollamaAvailable: !!aiStatus,
      model: null,
      status: aiStatus ? 'available' : 'unavailable',
    },
    summary: {
      success: results.filter((item) => item.success).length,
      total: results.length,
      partialSuccess: results.some((item) => item.success) && results.some((item) => !item.success),
    },
    results,
  };
};

export const runAll = async (req: Request, res: Response): Promise<void> => {
  res.json(await runAutomationPipeline(req.body ?? {}));
};
