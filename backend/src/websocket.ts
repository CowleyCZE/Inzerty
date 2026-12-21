import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage } from 'http';
import { safeEqual } from './middleware/auth.js';

interface Client extends WebSocket {
  userId?: string;
  matchKeys?: string[];
  isAlive?: boolean;
}

interface Notification {
  type: 'match_created' | 'match_updated' | 'fraud_alert' | 'meeting_reminder' | 'verification_code';
  title: string;
  message: string;
  data?: any;
  timestamp: string;
  priority: 'low' | 'medium' | 'high';
}

const MAX_CLIENTS = 50;
const MAX_MATCH_KEYS = 100;

/** WS autentizace stejným API klíčem jako REST (?token= nebo ?apiKey=). Bez klíče jen mimo produkci. */
export const isWsAuthorized = (url: URL): boolean => {
  const expected = process.env.API_KEY?.trim();
  if (!expected) return process.env.NODE_ENV !== 'production';
  const provided = url.searchParams.get('token') || url.searchParams.get('apiKey') || '';
  return safeEqual(provided, expected);
};

class WebSocketService {
  private wss: WebSocketServer | null = null;
  private clients: Map<string, Set<Client>> = new Map();
  private matchSubscribers: Map<string, Set<Client>> = new Map();
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  initialize(port: number, host = '127.0.0.1') {
    if (this.wss) return;
    this.wss = new WebSocketServer({ port, host, maxPayload: 64 * 1024 });

    this.wss.on('connection', (ws: Client, request: IncomingMessage) => {
      const url = new URL(request.url || '', `http://localhost:${port}`);
      if (!isWsAuthorized(url)) {
        ws.close(4401, 'Unauthorized');
        return;
      }
      const total = Array.from(this.clients.values()).reduce((n, s) => n + s.size, 0);
      if (total >= MAX_CLIENTS) {
        ws.close(4429, 'Too many clients');
        return;
      }
      const userId = (url.searchParams.get('userId') || 'anonymous').slice(0, 100);
      const matchKeys = (url.searchParams.get('matchKeys')?.split(',').filter(Boolean) || []).slice(0, MAX_MATCH_KEYS);
      ws.userId = userId;
      ws.matchKeys = matchKeys;
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });

      if (!this.clients.has(userId)) this.clients.set(userId, new Set());
      this.clients.get(userId)?.add(ws);
      matchKeys.forEach((key) => {
        if (!this.matchSubscribers.has(key)) this.matchSubscribers.set(key, new Set());
        this.matchSubscribers.get(key)?.add(ws);
      });

      ws.on('message', (message) => {
        try {
          this.handleMessage(ws, JSON.parse(message.toString()));
        } catch {
          /* neplatná zpráva se ignoruje */
        }
      });

      ws.on('close', () => {
        this.clients.get(userId)?.delete(ws);
        if (this.clients.get(userId)?.size === 0) this.clients.delete(userId);
        (ws.matchKeys || []).forEach((key) => this.matchSubscribers.get(key)?.delete(ws));
      });
      ws.on('error', () => undefined);

      this.sendToClient(ws, {
        type: 'verification_code',
        title: 'Připojeno',
        message: 'Real-time notifikace jsou aktivní',
        timestamp: new Date().toISOString(),
        priority: 'low',
        data: { connected: true },
      });
    });

    this.heartbeat = setInterval(() => {
      this.clients.forEach((set) => set.forEach((ws) => {
        if (ws.isAlive === false) { ws.terminate(); return; }
        ws.isAlive = false;
        try { ws.ping(); } catch { ws.terminate(); }
      }));
    }, 30000);
    this.heartbeat.unref?.();

    this.wss.on('error', (error) => console.error('WebSocket Server Error:', error));
  }

  private handleMessage(client: Client, data: any) {
    if (data?.type === 'subscribe' && typeof data.matchKey === 'string') this.subscribeToMatch(client, data.matchKey);
    else if (data?.type === 'unsubscribe' && typeof data.matchKey === 'string') this.unsubscribeFromMatch(client, data.matchKey);
  }

  private subscribeToMatch(client: Client, matchKey: string) {
    client.matchKeys = client.matchKeys || [];
    if (client.matchKeys.length >= MAX_MATCH_KEYS) return;
    if (!client.matchKeys.includes(matchKey)) client.matchKeys.push(matchKey);
    if (!this.matchSubscribers.has(matchKey)) this.matchSubscribers.set(matchKey, new Set());
    this.matchSubscribers.get(matchKey)?.add(client);
  }

  private unsubscribeFromMatch(client: Client, matchKey: string) {
    client.matchKeys = (client.matchKeys || []).filter((k) => k !== matchKey);
    this.matchSubscribers.get(matchKey)?.delete(client);
  }

  public sendToClient(client: Client, notification: Notification) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...notification }));
    }
  }

  public sendToUser(userId: string, notification: Notification) {
    this.clients.get(userId)?.forEach((client) => this.sendToClient(client, notification));
  }

  public sendToMatchSubscribers(matchKey: string, notification: Notification) {
    this.matchSubscribers.get(matchKey)?.forEach((client) => this.sendToClient(client, notification));
  }

  public broadcast(notification: Notification) {
    this.clients.forEach((set) => set.forEach((client) => this.sendToClient(client, notification)));
  }

  public notifyNewMatch(matchKey: string, _userId?: string) {
    this.sendToMatchSubscribers(matchKey, {
      type: 'match_created', title: 'Nová shoda!', message: 'Byla nalezena nová shoda inzerátů',
      data: { matchKey }, timestamp: new Date().toISOString(), priority: 'high',
    });
  }

  public notifyFraudAlert(matchKey: string, _userId: string, riskLevel: string) {
    this.sendToMatchSubscribers(matchKey, {
      type: 'fraud_alert', title: '⚠️ Upozornění na podvod', message: `Detekováno ${riskLevel} riziko u obchodu`,
      data: { matchKey, riskLevel }, timestamp: new Date().toISOString(), priority: 'high',
    });
  }

  public notifyMeetingReminder(matchKey: string, userId: string, meetingTime: string) {
    this.sendToUser(userId, {
      type: 'meeting_reminder', title: '📅 Připomínka schůzky', message: 'Schůzka za 30 minut',
      data: { matchKey, meetingTime }, timestamp: new Date().toISOString(), priority: 'medium',
    });
  }

  public notifyVerificationCode(userId: string, code: string) {
    this.sendToUser(userId, {
      type: 'verification_code', title: '🔐 Ověřovací kód', message: `Váš ověřovací kód je: ${code}`,
      data: { code }, timestamp: new Date().toISOString(), priority: 'high',
    });
  }

  public getStats() {
    return {
      connectedClients: Array.from(this.clients.values()).reduce((n, s) => n + s.size, 0),
      subscribedMatches: this.matchSubscribers.size,
      clients: Array.from(this.clients.keys()),
    };
  }

  public dispose() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.clients.forEach((set) => set.forEach((ws) => { try { ws.close(); } catch { /* noop */ } }));
    this.clients.clear();
    this.matchSubscribers.clear();
    this.wss?.close();
    this.wss = null;
  }
}

export const wsService = new WebSocketService();
export type { Notification };
