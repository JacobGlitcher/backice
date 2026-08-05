---
name: add-migration
description: Safely add a numbered SQL migration in this project — naming, column conventions, foreign key behaviour, indexes, constraints, and the expand/contract pattern for destructive changes. Use for any schema change: new table, new column, altered type, dropped column, new index or constraint. Triggers on "add a table", "add a column", "change the schema", "migration", "alter table", "add an index".
---

# Add a migration

Schema changes only ever happen through a numbered file in `server/src/db/migrations/`. Read
`docs/DATABASE.md` for the conventions; this is the procedure.

## The rule that matters most

**Never edit a migration that has already been applied anywhere.** Not to fix a typo, not "it's only
local". Applied files are history; changing one makes your database and the record of it disagree,
and every other environment silently diverges. Fix forward with a new migration.

## Steps

### 1. Check current state

```bash
npm run migrate:status
ls server/src/db/migrations/
```

Take the next number, zero-padded, with a descriptive snake_case name:
`0007_add_postings_status_index.sql`. One logical change per file.

### 2. Write it

Start every file with the rollback, as a comment. If you can't write one, that's information you
need before applying it.

```sql
-- 0007_add_postings_status_index.sql
-- Rollback: drop index if exists idx_postings_status_created;

create index idx_postings_status_created
  on postings (status, created_at desc);
```

Conventions, all from `docs/DATABASE.md`:

- `snake_case`, plural tables.
- `id uuid primary key default gen_random_uuid()`
- `created_at timestamptz not null default now()` — **`timestamptz`, never `timestamp`**
- `not null` unless nullability is a deliberate decision
- statuses: `text` + `check (status in (...))`, not a Postgres enum
- money: `numeric(12,2)` or integer minor units, never `float`
- emails: `citext` + unique

Every foreign key states its behaviour explicitly:

```sql
company_id uuid not null references companies(id) on delete cascade,   -- owned child
user_id    uuid not null references users(id)     on delete restrict,  -- must block deletion
```

Then index it — **Postgres does not index foreign keys automatically**, and an unindexed FK makes
both joins and the parent's `on delete` scan.

### 3. Indexes

Add one because a query needs it. Composite order: equality column first, then range/sort. Unique
constraints already create an index — don't duplicate. Name them `idx_<table>_<columns>`.

### 4. Destructive changes: expand / contract

Dropping or renaming a column in one step breaks any running instance of the old code. Do it in
phases, in separate migrations:

1. **Expand** — add the new column, nullable, with no code change.
2. **Backfill** — `update … set new = old` (in batches if the table is large).
3. **Switch** — deploy code that writes and reads the new column.
4. **Contract** — a later migration adds `not null` and drops the old column.

Practise this even locally. It's the difference between a schema change and an outage, and it's the
kind of thing that's only obvious once someone shows you.

### 5. Apply and verify

```bash
npm run migrate
psql "$DATABASE_URL" -c '\d postings'
npm run migrate:status
```

Then prove it's reproducible from nothing:

```bash
docker compose down -v && docker compose up -d && npm run migrate && npm run seed
```

A migration that only works on *your* database is broken.

### 6. Follow through

- Update the entity types and the row→entity mapper in the repository.
- Update `docs/API.md` if the change is visible in a response.
- Update seeds and test factories.
- Commit the migration together with the code that needs it.

## Checklist

- [ ] New file, next number, never an edit to an applied one
- [ ] Rollback written as a comment at the top
- [ ] `timestamptz`, `not null` by default, sane defaults
- [ ] Every FK has an explicit `on delete` **and** an index
- [ ] Constraints in the database, not only in Zod
- [ ] Destructive change split into expand/backfill/switch/contract
- [ ] Runs clean from an empty database
- [ ] Types, mapper, seeds and tests updated

## Explain while you work

- Why the constraint belongs in the database even though Zod already validates it (concurrency: two
  requests can both pass a check-then-insert; only the unique index is atomic).
- What `on delete cascade` will actually delete, out loud, before choosing it.
- Why the index you're adding helps — ideally with `EXPLAIN ANALYZE` before and after.