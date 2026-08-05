import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../app.js';

// Note: `app` is imported, never started. Supertest binds an ephemeral port itself — that is the
// whole reason app.ts and index.ts are separate files.

describe('GET /health', () => {
  it('reports liveness without touching the database', async () => {
    const res = await request(app).get('/health').expect(200);

    expect(res.body).toMatchObject({ status: 'ok' });
    expect(res.body.uptime).toBeTypeOf('number');
  });
});

describe('GET /health/db', () => {
  it('reports the database as reachable', async () => {
    const res = await request(app).get('/health/db').expect(200);

    expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
    expect(res.body.latencyMs).toBeTypeOf('number');
  });
});

describe('unmatched routes', () => {
  it('returns the standard error envelope, not an HTML stack trace', async () => {
    const res = await request(app).get('/definitely-not-a-route').expect(404);

    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.message).toContain('/definitely-not-a-route');
  });
});

describe('security headers', () => {
  it('sets Helmet defaults and hides the framework', async () => {
    const res = await request(app).get('/health').expect(200);

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
