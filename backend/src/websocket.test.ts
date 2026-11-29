import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { wsService, verifyWsToken } from './websocket.js';
import type { Notification } from './websocket.js';

const API_KEY = 'test-ws-key';
const NOTIFICATION: Notification = {
  type: 'match_created',
  title: 'Test',
  message: 'Testovací notifikace',
  timestamp: new Date().toISOString(),
  priority: 'low',
};

interface TestClient {
  client: WebSocket;
  messages: Record<string, unknown>[];
  opens: number;
  closes: number;
  closeCode: number | null;
}

const connect = (path: string): TestClient => {
  const client = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  const state: TestClient = { client, messages: [], opens: 0, closes: 0, closeCode: null };
  client.on('open', () => state.opens++);
  client.on('close', (code) => {
    state.closes++;
    state.closeCode = code;
  });
  client.on('message', (data) => {
    state.messages.push(JSON.parse(data.toString()));
  });
  client.on('error', () => undefined);
  return state;
};

const waitForOpen = (t: TestClient): Promise<void> =>
  new Promise((resolve, reject) => {
    if (t.opens > 0) {
      resolve();
      return;
    }
    const timeout = setTimeout(() => reject(new Error('Timeout čekání na open')), 5000);
    t.client.once('open', () => {
      clearTimeout(timeout);
      resolve();
    });
  });

const nextMessage = (t: TestClient): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    if (t.messages.length > 0) {
      resolve(t.messages.shift() as Record<string, unknown>);
      return;
    }
    const onMessage = (data: WebSocket.RawData) => {
      cleanup();
      resolve(JSON.parse(data.toString()));
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timeout čekání na zprávu'));
    }, 5000);
    const cleanup = () => {
      clearTimeout(timeout);
      t.client.off('message', onMessage);
    };
    t.client.on('message', onMessage);
  });

const waitForClose = (t: TestClient): Promise<void> =>
  new Promise((resolve, reject) => {
    if (t.closes > 0) {
      resolve();
      return;
    }
    const timeout = setTimeout(() => reject(new Error('Timeout čekání na close')), 5000);
    t.client.once('close', () => {
      clearTimeout(timeout);
      resolve();
    });
  });

let port: number;

describe('WebSocket služba (Bod 18)', () => {
  beforeAll(async () => {
    process.env.API_KEY = API_KEY;
    process.env.NODE_ENV = 'test';
    wsService.initialize(0);
    port = 0;
    for (let i = 0; i < 50 && !port; i++) {
      port = wsService.getPort() ?? 0;
      if (!port) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  afterAll(() => {
    wsService.dispose();
    delete process.env.API_KEY;
  });

  it('ověření tokenu: bez API_KEY mimo produkci povoluje, v produkci odmítá', () => {
    delete process.env.API_KEY;
    process.env.NODE_ENV = 'test';
    expect(verifyWsToken(null)).toBe(true);

    process.env.NODE_ENV = 'production';
    expect(verifyWsToken(null)).toBe(false);

    process.env.NODE_ENV = 'test';
    process.env.API_KEY = API_KEY;
    expect(verifyWsToken(API_KEY)).toBe(true);
    expect(verifyWsToken('špatný-klíč')).toBe(false);
    expect(verifyWsToken(null)).toBe(false);
  });

  it('odmítne spojení s neplatným tokenem (kód 1008)', async () => {
    const t = connect('/?userId=u1&token=špatný');
    await waitForClose(t);
    expect(t.closeCode).toBe(1008);
  });

  it('přijme spojení s platným tokenem a pošle uvítací zprávu', async () => {
    const t = connect(`/?userId=hello&token=${API_KEY}`);
    await waitForOpen(t);
    const message = await nextMessage(t);
    expect(message['type']).toBe('verification_code');
    expect(message['data']).toMatchObject({ connected: true });
    t.client.close();
  });

  it('dvě spojení se stejným userId dostanou obě notifikaci, zavření jednoho nezruší doručování druhému', async () => {
    const a = connect(`/?userId=multi&token=${API_KEY}`);
    const b = connect(`/?userId=multi&token=${API_KEY}`);
    await Promise.all([waitForOpen(a), waitForOpen(b)]);

    await Promise.all([nextMessage(a), nextMessage(b)]);

    wsService.sendToUser('multi', NOTIFICATION);
    const [msgA, msgB] = await Promise.all([nextMessage(a), nextMessage(b)]);
    expect(msgA['title']).toBe('Test');
    expect(msgB['title']).toBe('Test');

    a.client.close();
    await new Promise((resolve) => setTimeout(resolve, 200));

    wsService.sendToUser('multi', NOTIFICATION);
    const msgB2 = await nextMessage(b);
    expect(msgB2['title']).toBe('Test');

    b.client.close();
  });

  it('limituje počet odebíraných matchKeys (max. 50)', async () => {
    const t = connect(`/?userId=lucky&token=${API_KEY}&matchKeys=${Array.from({ length: 60 }, (_, i) => `m${i}`).join(',')}`);
    await waitForOpen(t);
    await nextMessage(t);

    for (let i = 50; i < 60; i++) {
      t.client.send(JSON.stringify({ type: 'subscribe', matchKey: `x${i}` }));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));

    const stats = wsService.getStats();
    expect(stats.subscribedMatches).toBeLessThanOrEqual(55);
    t.client.close();
  });
});
