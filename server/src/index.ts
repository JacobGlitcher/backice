import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { pool } from './db/pool.js';

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'server listening');
});

/**
 * LEARNING: graceful shutdown. On deploy, the orchestrator sends SIGTERM and then kills the
 * process after a grace period. Without this handler the process dies immediately, cutting
 * in-flight requests mid-response and abandoning open database connections.
 *
 * Order matters: stop accepting new connections and let running requests finish, *then* close the
 * pool. Closing the pool first would fail the very requests we are trying to let complete.
 */
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');

  // If something hangs, don't wait forever — a stuck process gets SIGKILLed anyway, less cleanly.
  const forceExit = setTimeout(() => {
    logger.error('shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  try {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await pool.end();
    logger.info('shutdown complete');
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'error during shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

// A promise rejection nobody handled means state is unknown. Log it loudly rather than continuing
// in a state the code never anticipated.
process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'unhandled promise rejection');
});
