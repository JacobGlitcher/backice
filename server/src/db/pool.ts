import pg from 'pg';
import type { QueryResult, QueryResultRow } from 'pg';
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

/**
 * Anything slower than this gets logged. 200ms is arbitrary and deliberately low for a database
 * this size — the point is to notice a query that has quietly stopped using an index, long before
 * anyone would call it an incident.
 */
const SLOW_QUERY_MS = 200;

/** What the timing wrapper needs from whatever it wraps. Structurally identical to `Queryable`. */
interface QueryRunner {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

/**
 * Wraps a pool or a client so every statement is timed.
 *
 * LEARNING: two things are deliberately absent from that log line.
 *
 * The **parameters** are never logged. They are user data — a password on the register path, an
 * email everywhere else — and a slow-query log that captures them is a credential leak sitting in
 * whatever ships your logs. The statement text alone identifies the query.
 *
 * The **request id** is also missing, because a pool has no idea which request borrowed it. Getting
 * it here means either threading a context argument through every repository, or `AsyncLocalStorage`
 * — the real answer, and a conversation of its own.
 */
export function instrument(runner: QueryRunner): QueryRunner {
  return {
    async query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) {
      const startedAt = performance.now();
      try {
        return await runner.query<R>(text, values);
      } finally {
        const durationMs = Math.round(performance.now() - startedAt);
        if (durationMs >= SLOW_QUERY_MS) {
          logger.warn(
            { durationMs, sql: text.replace(/\s+/g, ' ').trim().slice(0, 300) },
            'slow query',
          );
        }
      }
    },
  };
}

/**
 * What repositories actually use: the pool, with timing. Swapping their default from `pool` to `db`
 * was the entire cost of instrumenting every query in the codebase — no repository changed shape,
 * because both satisfy the same structural `Queryable`.
 */
export const db = instrument(pool);
