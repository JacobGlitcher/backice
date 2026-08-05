---
name: review-backend
description: Review backend code in this project against its rules — layering, SQL injection and parameterization, missing ownership checks (IDOR), transaction correctness, N+1 queries, error and status-code contract, leaked sensitive fields, missing indexes, and test coverage. Use before considering a change done, and especially when the owner wrote the code and wants feedback. Triggers on "review this", "is this right", "check my code", "did I miss anything", "PR review".
---

# Review backend code

This is a learning repo, so a review has two jobs: catch the real defect, and explain what generalises.

## How to review

Read the diff, then check it against the list below **in this order** — security and correctness
first, style last. Report findings ranked by severity, each with: what's wrong, what breaks
concretely, and the fix. Don't pad the list with nits to look thorough; three real findings beat
fifteen preferences.

When the owner wrote the code, lead with what's right, then the findings. Be direct about actual
bugs — a review that softens a real vulnerability is a bad review.

## Security — blocking

- [ ] **Every SQL value parameterized.** Any string interpolation into SQL is a blocker, no
      exceptions. Identifiers (`ORDER BY`, dynamic columns) must come from a closed allowlist.
- [ ] **Ownership checked.** For every route that takes a resource id: can user A pass user B's id
      and get a result? Check update and delete and nested routes, not just the read. This is the
      most common real vulnerability and it is always a one-line omission.
- [ ] **Authorization present** where the role matters — and 404 rather than 403 where existence
      itself is sensitive.
- [ ] **No sensitive field escapes** — `password_hash`, token hashes, internal ids. Check the actual
      `select` list and the response mapper, not just the type.
- [ ] **Mass assignment** — is `req.body` spread into an insert or update? Is the body schema
      `.strict()`? Could a client set `role`, `status`, or an ownership column?
- [ ] **Secrets** from validated env only; nothing logged that shouldn't be (bodies, headers, tokens).
- [ ] **Expensive or auth-related endpoints rate limited.**

## Correctness

- [ ] **Layering** — no SQL outside a repository, no `req`/`res` inside a service, no layer skipped.
- [ ] **Transactions** — does this write more than one table, or read-then-write based on what it
      read? If so: is it in `withTransaction`, and did *every* repository call receive the `client`?
      One that used the pool instead silently escapes the transaction.
- [ ] **Race conditions** — check-then-insert where a unique constraint should be the guard;
      read-then-update without `FOR UPDATE` or an atomic statement.
- [ ] **N+1** — any query inside a loop or a `.map` over rows. Should be a join or `= ANY($1)`.
- [ ] **Error contract** — typed `AppError`s thrown, nothing formatted in the route, status codes
      match `docs/API.md`, `code` values stable.
- [ ] **Validation at the edge** — body, params, *and* query; `.strict()`; coerced query params;
      length and range limits on everything.
- [ ] **List endpoints** — `limit` capped, sort allowlisted, total count correct.
- [ ] **Nullability** — `rows[0]` handled when nothing matched; `numeric`/`bigint` string returns
      handled.
- [ ] **Migration** — new column indexed if filtered/joined; FK has an explicit `on delete`; no
      edit to an already-applied migration.

## Tests

- [ ] Happy path, 400, 401, 403, 404, and the interesting conflict all present
- [ ] Integration tests use the real database, not mocks
- [ ] Negative assertions for sensitive fields
- [ ] No order dependence, no shared mutable state, nothing `.skip`ped
- [ ] Assertions are about outcomes, not call counts

## Quality

- [ ] No `any`, no `!` used to silence the compiler, no unexplained `ts-ignore`
- [ ] Naming per `docs/CONVENTIONS.md`; repository verbs vs service use-case names
- [ ] Logs structured (object first, static message), correctly levelled
- [ ] Comments explain *why*; no restated code
- [ ] `docs/API.md` updated in the same change; `docs/DECISIONS.md` if a real choice was made

## Report format

```md
**Blocking**
1. `postings.repository.ts:34` — sort key interpolated into ORDER BY.
   A request with `?sort=title; drop table postings--` executes arbitrary SQL.
   Fix: map through the SORT_COLUMNS allowlist; the Zod enum alone doesn't protect the raw path.

**Should fix**
2. `applications.service.ts:22` — insert and counter update aren't in one transaction.
   A failure between them leaves the count permanently wrong. Wrap in `withTransaction` and pass
   `client` to both repository calls.

**Consider**
3. `postings.repository.ts:51` — `where company_id = $1` has no index; add one with the next migration.

**Good:** ownership check in the service rather than middleware — correct, since it needs the row.
```

## Teach one thing

Close with a single generalisable lesson from the review — the pattern, not the instance. "Any
read-then-write on the same row needs a lock or an atomic statement; here's how to spot the shape."
One lesson, not five: the point is that it sticks.