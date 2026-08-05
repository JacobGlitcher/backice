import type { QueryResult, QueryResultRow } from 'pg';
import { db, instrument, pool } from './pool.js';

/**
 * Anything a query can run on.
 *
 * Structural rather than `Pool | PoolClient`: a plain object with a `query` method satisfies it, so
 * the timed wrapper in `pool.ts` can stand in anywhere a repository expects a connection. That is
 * what lets every statement be measured without a single repository knowing about it.
 */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

/**
 * LEARNING: a transaction is a *connection-scoped* thing, not a database-scoped one. `begin` and
 * `commit` are ordinary statements sent down one connection, so every query that is meant to be
 * part of the transaction must run on that same client. This is why the callback receives one —
 * using the pool inside would silently grab a *different* connection, and that work would commit
 * independently and survive the rollback.
 *
 * The transaction is opened in the service layer, which is the layer that knows what "one unit of
 * work" means. Repositories never decide it.
 */
export async function withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query('begin');
    // The callback gets a timed view of the same client, so statements inside a transaction are
    // measured exactly like statements outside one.
    const result = await fn(instrument(client));
    await client.query('commit');
    return result;
  } catch (err) {
    // The rollback can itself fail — typically because the connection is already gone. If it does,
    // the *original* error is the one worth propagating, so swallow this one rather than let it
    // replace the real cause.
    try {
      await client.query('rollback');
    } catch {
      /* connection is unusable; the pool discards it on release */
    }
    throw err;
  } finally {
    // Not releasing is the leak that eventually exhausts the pool and hangs every request. It
    // belongs in `finally` precisely because both paths above exit early.
    client.release();
  }
}

export { db };
