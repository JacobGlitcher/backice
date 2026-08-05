# Database

PostgreSQL 16 in Docker. Access through `pg` with raw SQL — no ORM, no query builder, until
Milestone 5+ (see `docs/ROADMAP.md`).

## Why raw SQL first

An ORM is a translation layer. You cannot judge a translation you can't read. Writing the queries by
hand for a few months means that when Prisma is introduced you'll recognise what it generates, spot
the N+1 it quietly creates, and know when to drop to raw SQL anyway. Every senior backend engineer
can read a query plan; not all of them can write Prisma.

## Connection

One `pg.Pool` for the process, created in `db/pool.ts`. Never a `Client` per request — connection
setup is expensive and Postgres has a hard connection limit.

```ts
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,                        // stay well under Postgres max_connections
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000, // fail fast instead of hanging the request
});
```

Close it on `SIGTERM` (`await pool.end()`) and in the Vitest global teardown — an open pool keeps
the process alive and Vitest will appear to hang.

## Schema conventions

- `snake_case` everywhere; plural table names.
- Primary key: `id uuid primary key default gen_random_uuid()`. (`pgcrypto` is built in on PG 13+.)
  UUIDs over serial ints so ids aren't enumerable and don't leak row counts.
- Timestamps: `created_at timestamptz not null default now()`, `updated_at timestamptz not null
  default now()`. **`timestamptz`, never `timestamp`** — the latter silently discards the offset and
  you find out during a DST change.
- `updated_at` needs a trigger, not just the default. A DEFAULT is only consulted on INSERT, so
  without one the column records the creation time forever. Migration `0002` defines a shared
  `set_updated_at()` function; every table with an `updated_at` gets a matching
  `before update ... for each row execute function set_updated_at()` trigger in its own migration.
  The alternative — writing `set updated_at = now()` in every UPDATE — works until someone forgets
  once.
- Money: `numeric(12,2)` or integer minor units. Never `float`.
- Email: `citext` (case-insensitive) with a unique constraint. Enable with
  `create extension if not exists citext;` in migration 0001.
- Enums: a `text` column with a `check (status in ('draft','published'))` constraint. Postgres
  native enums are painful to alter; the check constraint is easy to change in a migration.
- `not null` by default. A nullable column is a decision you should be able to justify.
- Every foreign key declares its behaviour: `on delete cascade` for owned children (a posting's
  applications), `on delete restrict` for references that should block deletion, `on delete set
  null` for optional links. Not choosing means you get `no action` and a confusing runtime error.

Constraints belong in the database, not only in Zod. Application validation is for good error
messages; the constraint is what's actually true. Two concurrent requests can both pass a
"does this email exist?" check — only the unique index stops the duplicate.

## Migrations

Plain numbered SQL files applied by a small runner in `db/migrate.ts`.

```
db/migrations/
  0001_enable_extensions.sql
  0002_create_users.sql
  0003_add_users_role.sql
```

Rules:
1. **Never edit a migration that has been applied anywhere.** Add a new one. The file is a
   historical record; editing it makes environments silently diverge.
2. One logical change per migration.
3. Each migration runs inside a transaction — Postgres has transactional DDL, so a failed migration
   leaves nothing half-applied. (Exception: `create index concurrently`, which cannot run in a
   transaction. You won't need it at this scale; when you do, that's a documented special case.)
4. Applied migrations are recorded in `schema_migrations (version text primary key, applied_at
   timestamptz default now())`. The runner applies anything not in that table, in filename order.
5. Write the rollback in a comment at the top of the file even if the runner doesn't automate it —
   it forces you to think about reversibility.
6. Destructive changes are two deploys: add the new column, backfill, switch the code, then drop the
   old one in a later migration. Practise this now; it's what production requires.

Use the `add-migration` skill — it has the checklist.

## Queries

**Parameterized. Always.**

```ts
// correct
const { rows } = await pool.query<UserRow>(
  'select id, email, created_at from users where email = $1',
  [email],
);

// never — SQL injection, no exceptions, not even for "trusted" input
await pool.query(`select * from users where email = '${email}'`);
```

Parameters can't be identifiers. `ORDER BY $1` does not work — map a validated sort key to a literal
column name in code, from an allowlist.

The `write-sql` skill covers the rest of the patterns: `IN` lists via `= ANY($1)`, `returning`,
upserts, keyset vs offset pagination, and row→entity mapping.

## Transactions

Anything that writes to more than one table, or reads-then-writes based on what it read, needs one.

```ts
export async function withTransaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();          // the leak that takes down production
  }
}
```

- The transaction is opened in the **service**; repository functions take an optional
  `client: PoolClient | Pool` so they can run inside one.
- Never `await` an HTTP call or anything slow while a transaction is open — you're holding a
  connection and possibly row locks.
- `SELECT … FOR UPDATE` when you read a row you're about to update based on its current value.
  Without it, two concurrent requests both read the old value and one write is lost.

## Indexes

- Foreign keys are **not** automatically indexed in Postgres. Index every FK you filter or join on.
- Index what appears in `WHERE`, `JOIN`, and `ORDER BY`. Composite index order matters: put the
  equality column first, the range/sort column second.
- Unique constraints create their index for free — don't add a duplicate.
- Every index costs write speed and storage. Add them because a query needs one, not preemptively.
- Verify with `EXPLAIN ANALYZE` before and after. `Seq Scan` on a large table in a hot path is the
  signal; `Index Scan` is the fix confirmed. Reading query plans is a core skill — do this by hand
  in `psql` at least a dozen times.

## Local workflow

```bash
docker compose up -d
docker compose logs -f postgres
psql "$DATABASE_URL"                       # or: docker compose exec postgres psql -U app -d app

npm run migrate                            # apply pending
npm run migrate:status                     # what's applied
npm run seed
docker compose down -v && docker compose up -d && npm run migrate && npm run seed   # nuke & rebuild
```

Useful in `psql`: `\dt` tables · `\d users` describe · `\di` indexes · `\x` expanded output ·
`\timing` show query duration.

Two databases: `app` for development and `app_test` for the integration suite. Tests must never run
against the dev database — the suite truncates tables.