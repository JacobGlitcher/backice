import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const { Pool } = pg;

// LEARNING: one pool for the whole process, never a Client per request.
// Opening a Postgres connection costs a TCP handshake plus authentication plus backend process
// startup — tens of milliseconds. The pool keeps a small set of connections open and hands them
// out. Postgres also has a hard `max_connections` limit (100 by default), so "a connection per
// request" stops working the moment you have traffic.
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  // Fail fast instead of leaving a request hanging when the database is unreachable.
  connectionTimeoutMillis: 5_000,
});

// Fires for errors on *idle* clients (the database restarted, the network dropped the connection).
// Without a handler, Node treats it as an unhandled 'error' event and kills the process.
pool.on('error', (err) => {
  logger.error({ err }, 'unexpected error on idle postgres client');
});
