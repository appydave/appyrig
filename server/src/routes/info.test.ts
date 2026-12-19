import { describe, it, expect } from 'vitest';
import request from 'supertest';
import express from 'express';
import { env } from '@server/config/env.js';
import infoRouter from './info.js';

const app = express();

app.use(infoRouter);

describe('GET /api/info', () => {
  it('returns server info', async () => {
    const res = await request(app).get('/api/info');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.data.nodeVersion).toBe(process.version);
    expect(res.body.data.environment).toBe(env.NODE_ENV);
    expect(res.body.data.port).toBe(env.PORT);
    expect(res.body.data.clientUrl).toBe(env.CLIENT_URL);
    expect(res.body.data.uptime).toBeGreaterThanOrEqual(0);
  });
});
