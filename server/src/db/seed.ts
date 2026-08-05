import { pool } from './pool.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Development data. Seeds must be idempotent — running this twice should not produce duplicates,
 * which in practice means `on conflict do nothing` or `on conflict do update` on a unique column.
 *
 * There is nothing to seed until Milestone 1 creates the first tables.
 */
async function seed(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('refusing to seed a production database');
  }

  logger.info({ database: new URL(env.DATABASE_URL).pathname.slice(1) }, 'seeding');

  // Milestone 1: insert workspaces, users, projects and tasks here.

  logger.info('seed complete (nothing to insert yet)');
}

try {
  await seed();
} catch (err) {
  logger.error({ err }, 'seed failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
