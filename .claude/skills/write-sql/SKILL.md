---
name: write-sql
description: Patterns for writing raw SQL with node-postgres in the repository layer — parameterized queries, joins, IN lists, upserts, pagination with total counts, transactions, row-to-entity mapping, and reading EXPLAIN ANALYZE. Use whenever writing or reviewing a query, or when a query is slow or returns the wrong rows. Triggers on "write a query", "SQL", "join", "pg", "slow query", "EXPLAIN", "N+1".
---

# Write SQL (raw `pg`)

All SQL lives in the repository layer. No ORM, no query builder — see ADR-001.

## Non-negotiable: parameterize

```ts
// correct
await pool.query('select * from users where email = $1', [email]);

// SQL injection — never, not even in a script, not even for "safe" input
await pool.query(`select * from users where email = '${email}'`);
```

Placeholders are `$1, $2, …` (not `?`), values go in the array. Parameters are **values only** —
they cannot be table or column names. For anything that becomes an identifier (`ORDER BY`, dynamic
column filters), map a validated key to a literal string in code:

```ts
const SORT_COLUMNS = { createdAt: 'created_at', title: 'title' } as const;
const column = SORT_COLUMNS[sortKey];          // sortKey came from a Zod enum
const direction = sortDir === 'asc' ? 'asc' : 'desc';
const sql = `select … order by ${column} ${direction} limit $1 offset $2`;
```

That interpolation is safe *because* both sides came from a closed set. Nothing else may be
interpolated.

## The patterns

**IN a list** — one parameter, not N:

```ts
await client.query('select * from users where id = any($1::uuid[])', [ids]);
```

`pg` maps a JS array to a Postgres array. This is also the fix for N+1: fetch parents, collect ids,
one batched query for children, group in JS.

**Insert and get the row back:**

```sql
insert into postings (company_id, title) values ($1, $2)
returning id, company_id, title, status, created_at
```

`returning` works on `update` and `delete` too — always cheaper than a follow-up `select`.

**Update only provided fields**, without building SQL dynamically:

```sql
update postings
set title       = coalesce($2, title),
    description = coalesce($3, description),
    updated_at  = now()
where id = $1
returning *
```

Pass `null` for fields not being changed. Readable, and no string building. (It can't set a column
*to* null — when that's needed, build the `set` clause from a fixed allowlist of column names.)

**Upsert:**

```sql
insert into refresh_tokens (user_id, token_hash) values ($1, $2)
on conflict (user_id) do update set token_hash = excluded.token_hash, updated_at = now()
returning *
```

**Paginated list** — two queries, same `where`:

```ts
const [rows, count] = await Promise.all([
  client.query(`select … from postings where status = $1 order by created_at desc limit $2 offset $3`,
    [status, limit, (page - 1) * limit]),
  client.query('select count(*)::int as total from postings where status = $1', [status]),
]);
```

Offset pagination degrades on deep pages — the database still walks every skipped row. Fine here;
keyset pagination (`where (created_at, id) < ($1, $2)`) is the Milestone 5 upgrade.

**Left join for "has none":**

```sql
select p.* from postings p
left join applications a on a.posting_id = p.id
where a.id is null
```

**Aggregate children without N+1:**

```sql
select p.*, count(a.id)::int as application_count
from postings p
left join applications a on a.posting_id = p.id
group by p.id
```

Cast counts to `::int` — Postgres returns `bigint` as a **string** in JS to avoid precision loss, so
`count(*)` without the cast gives you `"42"`.

## Transactions

Multi-table writes, or read-then-write-based-on-what-you-read:

```ts
await withTransaction(async (client) => {
  const app = await applicationsRepository.insert(input, client);
  await postingsRepository.incrementApplicationCount(input.postingId, client);
  return app;
});
```

Every repository call inside must receive `client` — one that uses the pool instead runs on a
different connection, outside the transaction, and won't roll back. This is a silent, nasty bug.

Read-modify-write needs a lock, or two concurrent requests both read the old value:

```sql
select balance from accounts where id = $1 for update
```

Or avoid the round-trip entirely with an atomic statement:
`update accounts set balance = balance - $2 where id = $1 and balance >= $2 returning balance`
— zero rows returned means insufficient funds, checked and applied in one atomic step.

## Types and mapping

```ts
type PostingRow = { id: string; company_id: string; created_at: Date; salary_min: number | null };

function toPosting(row: PostingRow): Posting {
  return { id: row.id, companyId: row.company_id, createdAt: row.created_at, salaryMin: row.salary_min };
}
```

`pool.query<PostingRow>()` is an *assertion*, not a check — TypeScript trusts you. Keep the row type
and the `select` list in sync by hand, and prefer explicit column lists over `select *` so a new
column doesn't silently appear.

Gotchas: `numeric` comes back as a **string** (arbitrary precision — parse deliberately);
`bigint` likewise; `rows[0]` is `undefined` when nothing matched, so use `rows[0]!` only after
checking `rowCount`, or handle the undefined properly.

## When it's slow

```sql
explain analyze select … ;
```

Read it inside-out. `Seq Scan` on a large table in a hot path → missing index. `Rows Removed by
Filter` in the thousands → the index isn't selective or isn't being used. Compare *actual* rows to
*estimated*; a big gap means stale statistics (`analyze <table>`).

Then add the index, re-run, and confirm it changed to `Index Scan`. Never add an index on faith.

## Review checklist

- [ ] Every value is a `$n` parameter; every identifier came from an allowlist
- [ ] Explicit column list, not `select *`
- [ ] `returning` instead of a follow-up select
- [ ] `count(*)::int`, and `numeric` handled deliberately
- [ ] Inside a transaction? Every call got the `client`
- [ ] Read-then-write? Locked or made atomic
- [ ] No query inside a loop
- [ ] Filter/join/sort columns are indexed
- [ ] Rows mapped to camelCase entities; no sensitive column selected into a response type