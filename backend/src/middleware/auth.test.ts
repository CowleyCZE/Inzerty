import { describe, it, expect, afterEach } from 'vitest';
import express from 'express';
import cors from 'cors';
import request from 'supertest';
import { corsOptions, requireApiKey } from './auth.js';

const makeApp = () => {
  const app = express();
  app.use(cors(corsOptions));
  app.use(requireApiKey);
  app.get('/ping', (_req, res) => res.json({ ok: true }));
  return app;
};

describe('requireApiKey', () => {
  const saved = { key: process.env.API_KEY, env: process.env.NODE_ENV, origins: process.env.CORS_ORIGINS };
  afterEach(() => {
    for (const [name, value] of [['API_KEY', saved.key], ['NODE_ENV', saved.env], ['CORS_ORIGINS', saved.origins]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('bez API_KEY mimo produkci propustí', async () => {
    delete process.env.API_KEY;
    process.env.NODE_ENV = 'test';
    expect((await request(makeApp()).get('/ping')).status).toBe(200);
  });

  it('bez API_KEY v produkci vrátí 503', async () => {
    delete process.env.API_KEY;
    process.env.NODE_ENV = 'production';
    expect((await request(makeApp()).get('/ping')).status).toBe(503);
  });

  it('s API_KEY odmítne chybějící i špatný klíč a přijme správný', async () => {
    process.env.API_KEY = 'tajny-klic';
    const app = makeApp();
    expect((await request(app).get('/ping')).status).toBe(401);
    expect((await request(app).get('/ping').set('x-api-key', 'spatny')).status).toBe(401);
    expect((await request(app).get('/ping').set('x-api-key', 'tajny-klic')).status).toBe(200);
  });
});

describe('CORS allowlist', () => {
  it('povolí lokální Vite a nepovolí cizí origin', async () => {
    delete process.env.API_KEY;
    const app = makeApp();
    const ok = await request(app).get('/ping').set('Origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const evil = await request(app).get('/ping').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });
});
