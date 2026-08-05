import { afterAll, beforeEach } from 'vitest';
import { TEST_DATABASE_URL, assertTestDatabase } from './test-env.js';

assertTestDatabase(TEST_DATABASE_URL);

// LEARNING: these assignments must happen before anything imports `config/env.ts`, which is why
// the pool is pulled in with a dynamic `import()` below instead of a normal top-level import.
// ESM evaluates all static imports before any module body runs — a static `import { pool }` here
// would read the environment before these lines executed, and the suite would connect to the dev
// database. Real environment variables beat the `.env` file (see config/env.ts), so this wins.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.LOG_LEVEL = 'silent';

const { pool } = await import('../src/db/pool.js');

/**
 * Truncate rather than drop-and-recreate: it is far faster, and `restart identity cascade` also
 * resets sequences so ids don't drift between runs.
 *
 * The statement is built inside Postgres with `format('%I', …)` so no identifier is interpolated
 * from JavaScript. `schema_migrations` is excluded — wiping it would make the schema look unapplied.
 */
beforeEach(async () => {
  await pool.query(`
    do $$
    declare stmt text;
    begin
      select 'truncate table ' || string_agg(format('%I', tablename), ', ') ||
             ' restart identity cascade'
        into stmt
      from pg_tables
      where schemaname = 'public' and tablename <> 'schema_migrations';

      if stmt is not null then
        execute stmt;
      end if;
    end $$;
  `);
});

// Without this Vitest appears to hang: an open pool keeps the event loop alive.
afterAll(async () => {
  await pool.end();
});
