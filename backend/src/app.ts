/**
 * Express Application Configuration
 */

import express from 'express';
import cors from 'cors';
import router from './routes/index.js';
import { corsOptions, requireApiKey } from './middleware/auth.js';
import { queryOne } from './utils/index.js';
import { wsService } from './websocket.js';
import { ollamaManager } from './utils/ollama-manager.js';

const app = express();

// Middleware
app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ limit: '1mb', extended: true }));

// Verejny health endpoint (bez tajemstvi) – pred autentizaci
app.get('/health', async (_req, res) => {
  try {
    const dbAlive = !!(await queryOne<{ ok: number }>('SELECT 1 as ok', [], 'SELECT 1 as ok', []));
    const ollama = await ollamaManager.checkStatus().catch(() => false);
    res.json({
      success: true,
      backend: true,
      db: dbAlive,
      ollama,
      ts: new Date().toISOString(),
    });
  } catch (error) {
    res.status(503).json({
      success: false,
      backend: true,
      db: false,
      ollama: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      ts: new Date().toISOString(),
    });
  }
});

// Autentizace pro cele REST API (viz middleware/auth.ts)
app.use(requireApiKey);

// API Routes
app.use(router);

// WebSocket API Endpoints (internal housekeeping)
app.get('/ws/stats', (req, res) => {
    res.json({ success: true, stats: wsService.getStats() });
});

app.post('/ws/test', (req, res) => {
    if (process.env.NODE_ENV === 'production') {
        res.status(404).json({ success: false, message: 'V produkci nelze odesílat testovací notifikace.' });
        return;
    }
    const { userId, type, title, message } = req.body;
    const payload = {
        type: type || 'match_created',
        title: title || 'Testová notifikace',
        message: message || 'Toto je testová notifikace',
        timestamp: new Date().toISOString(),
        priority: 'low' as const,
    };
    if (userId) {
        wsService.sendToUser(userId, payload);
    } else {
        wsService.broadcast(payload);
    }
    res.json({ success: true, message: 'Notifikace odeslána' });
});

export default app;
