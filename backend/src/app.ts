/**
 * Express Application Configuration
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import router from './routes/index.js';
import { queryOne } from './utils/index.js';
import { wsService } from './websocket.js';
import { ollamaManager } from './utils/ollama-manager.js';
import { corsOptions, requireApiKey } from './middleware/auth.js';
import { audit } from './services/jobs.service.js';
import { mcpHandler } from './mcp/server.js';

const app = express();
app.disable('x-powered-by');

app.use(cors(corsOptions));

// Větší těla jen tam, kde to dává smysl (exporty, hromadné akce, alerty s matches).
const largeJson = express.json({ limit: '5mb' });
const largeUrl = express.urlencoded({ limit: '5mb', extended: true });
const smallJson = express.json({ limit: '1mb' });
const smallUrl = express.urlencoded({ limit: '1mb', extended: true });
const LARGE_PREFIXES = ['/export', '/matches', '/alerts', '/automation', '/compare', '/scrape-all'];
app.use((req, res, next) => {
  const large = LARGE_PREFIXES.some((p) => req.path === p || req.path.startsWith(`${p}/`) || req.path.startsWith(`${p}-`));
  (large ? largeJson : smallJson)(req, res, (err) => {
    if (err) { next(err); return; }
    (large ? largeUrl : smallUrl)(req, res, next);
  });
});

// Veřejný health bez dat (jen booleany), zbytek API vyžaduje API klíč.
app.get('/health', async (_req, res) => {
  try {
    const dbAlive = !!(await queryOne<{ ok: number }>('SELECT 1 as ok', [], 'SELECT 1 as ok', []));
    const ollama = await ollamaManager.checkStatus().catch(() => false);
    res.json({ success: true, backend: true, db: dbAlive, ollama, ts: new Date().toISOString() });
  } catch {
    res.status(503).json({ success: false, backend: true, db: false, ollama: false, ts: new Date().toISOString() });
  }
});

// MCP endpoint má vlastní Bearer autentizaci a scopes (viz mcp/server.ts).
app.post('/mcp', mcpHandler);

app.use(requireApiKey);

// Audit zápisů (bez tajemství — audit() sanitizuje)
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) { next(); return; }
  res.on('finish', () => {
    void audit(`${req.method} ${req.originalUrl.split('?')[0]}`, { status: res.statusCode, body: req.body });
  });
  next();
});
app.use(router);

app.get('/ws/stats', (_req, res) => {
  res.json({ success: true, stats: wsService.getStats() });
});

app.post('/ws/test', (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    res.status(404).json({ success: false, message: 'Endpoint není v produkci dostupný.' });
    return;
  }
  const { userId, type, title, message } = req.body ?? {};
  const payload = {
    type: type || 'match_updated',
    title: title || 'Testová notifikace',
    message: message || 'Toto je testová notifikace',
    timestamp: new Date().toISOString(),
    priority: 'low' as const,
  };
  if (userId) wsService.sendToUser(String(userId), payload);
  else wsService.broadcast(payload);
  res.json({ success: true, message: 'Notifikace odeslána' });
});

app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Endpoint nenalezen.' });
});

// Jednotný tvar chyb; detaily jen mimo produkci.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof (err as any)?.status === 'number' ? (err as any).status
    : (err as any)?.type === 'entity.too.large' ? 413
    : err instanceof SyntaxError ? 400 : 500;
  const message = status === 413 ? 'Tělo požadavku je příliš velké.'
    : status === 400 ? 'Neplatný JSON v těle požadavku.'
    : 'Interní chyba serveru.';
  if (status >= 500) console.error('Unhandled API error:', err);
  res.status(status).json({
    success: false,
    message,
    ...(process.env.NODE_ENV !== 'production' && err instanceof Error ? { detail: err.message } : {}),
  });
});

export default app;
