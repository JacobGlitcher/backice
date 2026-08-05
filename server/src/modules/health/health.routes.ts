import { Router } from 'express';
import type { Request, Response } from 'express';
import { pool } from '../../db/pool.js';
import { ServiceUnavailableError } from '../../shared/errors.js';

export const healthRouter = Router();

/**
 * Liveness. Touches nothing. "Is this process running and able to answer?"
 *
 * LEARNING: keep this free of dependencies. If liveness queried the database, a 30-second database
 * blip would make an orchestrator conclude the *app* is dead and restart every healthy instance —
 * turning a small outage into a large one.
 */
healthRouter.get('/', (_req: Request, res: Response) => {
  res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

/** Readiness. "Can this process actually serve traffic?" — which requires the database. */
healthRouter.get('/db', async (req: Request, res: Response) => {
  const startedAt = Date.now();

  try {
    await pool.query('select 1');
  } catch (err) {
    // Log the real cause, return the contract. The client learns "unavailable", not our topology.
    req.log.error({ err }, 'health check: database unreachable');
    throw new ServiceUnavailableError('Database unavailable');
  }

  res.json({ status: 'ok', database: 'up', latencyMs: Date.now() - startedAt });
});
