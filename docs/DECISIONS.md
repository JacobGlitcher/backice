# Decisions

An ADR log. One entry per decision a future reader might question — including the ones that turn out
to be wrong, which stay in the file with a status of Superseded. The point is the *reasoning*; a
decision without a recorded reason gets re-litigated every few months.

Append new entries at the bottom. Never delete one.

**Template**

```md
## ADR-00N — <title>
**Date:** YYYY-MM-DD · **Status:** Accepted | Superseded by ADR-00M

**Context** — what forced a choice.
**Decision** — what we do.
**Alternatives** — what was rejected, and why.
**Consequences** — what this costs, and what would make us revisit.
```

---

## ADR-001 — Raw SQL with `pg` before any ORM
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — The owner is an experienced frontend developer learning backend. The main gap is
database fluency: schema design, joins, indexes, transactions, query plans. An ORM would produce
working features immediately while hiding all of it.

**Decision** — All database access is hand-written SQL through `pg`, in the repository layer, until
at least Milestone 5. Prisma is introduced later, in one module only, alongside a module still using
raw SQL, so the two can be compared directly.

**Alternatives** — Prisma from day one: faster features, but the thing being learned is exactly what
it abstracts. A query builder (Kysely/Knex): a middle ground that still keeps you from writing SQL.

**Consequences** — Slower feature delivery and more boilerplate: manual row→entity mapping, manual
migrations. Accepted, because that boilerplate *is* the curriculum. Revisit when the owner can read
an `EXPLAIN ANALYZE` plan and predict what an ORM will generate.

---

## ADR-002 — Layered architecture: routes → services → repositories
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — Small projects tend to put SQL directly in route handlers. It works until the same
query is needed in two places, or something needs testing without HTTP.

**Decision** — Three strict layers, feature-folder organised (`modules/<resource>/`). Routes know
HTTP, services know rules, repositories know SQL. No layer skipping.

**Alternatives** — Handlers with inline SQL (simpler, doesn't teach separation). Full hexagonal
architecture with ports and interfaces (teaches the wrong lesson at this size — ceremony before the
problem that motivates it).

**Consequences** — More files per feature. In exchange, services are unit-testable without a request
object, and there is exactly one place to look for any query.

---

## ADR-003 — Express 5, not Fastify or NestJS
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — Needed an HTTP framework that teaches transferable concepts rather than a framework's
own worldview.

**Decision** — Express 5. It is minimal, so middleware, routing and error handling are visible
rather than generated, and it's the framework most existing backend code and documentation assumes.
v5 (not v4) because async handler rejections propagate to the error middleware automatically.

**Alternatives** — Fastify: faster and better typed, but its plugin/encapsulation model is
Fastify-specific knowledge. NestJS: strong structure, but it *is* the architecture lesson — using it
would mean learning Nest instead of learning backend.

**Consequences** — More wiring by hand (validation, error handling, structure) — which is the
intent. Express's own TypeScript types are weaker; expect to declare `req.user` via module
augmentation.

---

## ADR-004 — Access token in memory, refresh token in an httpOnly cookie
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — JWTs cannot be revoked, and browser token storage is a real tradeoff, not a detail.

**Decision** — Short-lived access JWT (~15 min) held in client memory and sent as a `Bearer` header;
long-lived opaque refresh token in an `httpOnly; Secure; SameSite=Strict` cookie, with its hash
stored server-side and rotated on every use.

**Alternatives** — Access token in `localStorage`: one XSS and the account is gone. Server sessions
for everything: revocable and simple, but skips the stateless-auth concepts. Refresh token as a JWT:
no revocation, defeating the purpose.

**Consequences** — More moving parts: a refresh endpoint, a token table, rotation, and a frontend
that re-authenticates on page load. Logout can't invalidate an already-issued access token — bounded
by its short TTL, and that tradeoff is the lesson.

---

## ADR-005 — Integration tests hit a real Postgres, not mocks
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — Most backend bugs live where a mock would be: column names, constraints, cascades,
transaction boundaries. Mocked route tests pass while the application is broken.

**Decision** — Route tests run against a real `app_test` database via Supertest. Only service unit
tests mock the repository. Testcontainers is deferred until manual test-database management becomes
genuinely annoying.

**Alternatives** — Mock everything (fast, low confidence). Testcontainers immediately (better
isolation, but automates a workflow the owner hasn't experienced yet).

**Consequences** — Tests need Docker running and can't be fully parallel without per-worker
databases. Setup must truncate between tests and guard against pointing at the dev database.

---

## ADR-006 — Domain: a task / project tracker
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — The curriculum needs a domain with genuine roles, ownership rules, list/search
endpoints, and a plausible need for caching and realtime later.

**Decision** — A **task / project tracker**: `users`, `workspaces`, `workspace_members` (with a
role per membership), `projects`, `tasks`, `comments`.

The shape that makes this worth building is `workspace_members`: permission is not a column on the
user, it is a *row joining a user to a workspace*. "May this user edit this task?" therefore cannot
be answered by middleware alone — it needs a database read that walks task → project → workspace →
membership. That is the authorization pattern most real applications actually have, and the reason
`docs/ARCHITECTURE.md` puts ownership checks in the service layer rather than in a guard.

**Alternatives** — A job board (the original recommendation in `CLAUDE.md` §9): comparable
authorization, slightly richer search. Rejected only because the owner picked this one; the
curriculum value is near-identical. E-commerce: excellent for transactions, but a large surface area
before anything is learned. Social feed: strong caching problems, weak authorization.

**Consequences** — The earlier concern recorded against a task tracker was "dull queries". That is
a real risk and is mitigated deliberately, not ignored: the task list endpoint carries filtering
(status, assignee, project), sorting, pagination and a `COUNT(*)`, comment counts per task are the
designated N+1 exercise (Milestone 5), and the membership join is what makes an index actually
matter. If the queries still feel trivial by Milestone 5, add cross-workspace reporting — grouped
aggregates over tasks — rather than switching domains.

Code examples elsewhere in `docs/` that use a generic `users` / `projects` / `tasks` shape now
happen to match the real domain. They are still illustrative; build from `docs/ROADMAP.md`.

---

## ADR-007 — Postgres is published on host port 5433, not 5432
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — The development machine already runs a locally installed PostgreSQL 14 bound to
`127.0.0.1:5432`. Docker publishes to `0.0.0.0:5432`, so both can bind successfully and *no error is
reported* — but `localhost` resolves to `127.0.0.1` first, so every connection silently reaches the
local server instead of the container. The symptom is `role "app" does not exist`, which looks like
a credentials problem rather than a routing one.

**Decision** — `docker-compose.yml` publishes `5433:5432`. `DATABASE_URL` and `TEST_DATABASE_URL`
use port 5433.

**Alternatives** — Stop the local PostgreSQL: fixes it, but breaks whatever else on the machine
depends on it, and the conflict returns after a reboot. Bind Docker to `127.0.0.1:5432` explicitly:
does not help, since the conflict is on that exact address.

**Consequences** — Every connection string and `psql` invocation needs `-p 5433`. In exchange the
two servers can coexist and there is no ambiguity about which one is being used. Revisit if the
local PostgreSQL is ever removed.

---

## ADR-008 — Foreign key delete policy, and no surrogate key on `workspace_members`
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — Milestone 1 creates six related tables. Two choices in that schema will look
arbitrary later unless the reasoning is written down: what each `on delete` does, and why the
membership table has no `id`.

**Decision** — Every foreign key states its behaviour explicitly, chosen from three categories:

| Rule | Used for | Example |
| --- | --- | --- |
| `cascade` | the child is *part of* the parent and has no meaning without it | `projects.workspace_id`, `tasks.project_id`, `comments.task_id`, `workspace_members.*` |
| `set null` | an optional link; the row survives losing it | `tasks.assignee_id` |
| `restrict` | the reference is a historical fact and the delete must fail | `tasks.created_by`, `comments.author_id`, `workspaces.owner_id` |

`workspace_members` has primary key `(workspace_id, user_id)` and no surrogate `id`.

**Alternatives** — Defaulting to `no action` (what you get by omitting the clause): the delete still
fails, but with a message that names a constraint rather than a policy, and nobody chose it.
Cascading from `users` everywhere: convenient, and it silently deletes other people's work when one
account is removed. A surrogate `id` on `workspace_members`: conventional, and it makes "a user is
in a workspace once" an application-level check that two concurrent requests can both pass.

**Consequences** — Deleting a `users` row becomes impossible once that user has created a task,
written a comment, or owned a workspace. That is intended: account removal is a soft delete plus a
data-retention decision, not a `DELETE`. Expect a `deleted_at` column on `users` when the endpoint
is built. The composite key also means nothing can reference a membership row by id — if a future
feature needs that (per-membership settings, an invitation record), it gets a surrogate key in a new
migration at that point, not preemptively.

The delete rules are asserted in `server/src/db/schema.db.test.ts`; a migration that changes one of
them should fail that suite loudly.
---

## ADR-009 — 404 for a non-member, 403 for the wrong role
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — Every workspace-scoped route has two ways to say no, and picking the wrong one leaks.
A 403 is an admission that the resource exists: an attacker who can tell "403" from "404" can
enumerate valid ids without ever being allowed to read one.

**Decision** — The answer depends on what the caller already knows:

- **Not a member of the workspace → 404**, identical to an id that does not exist. This covers both
  "no such workspace" and "not yours", and `projects.service` deliberately reports `Project not
  found` — not `Workspace not found` — so the shape of the error reveals nothing either.
- **A member whose role is too low → 403.** They can already see the workspace, so there is nothing
  left to hide, and 404 would be actively unhelpful.
- **No or invalid token → 401**, before either check runs.

Membership is checked in the **service**, not in middleware, on *every* route — including reads.
`authorize()` handles only the platform role, which is carried in the token.

**Alternatives** — 403 everywhere: simpler and more "honest", and it hands out an existence oracle
for free. 404 everywhere: no leak, but a member who genuinely lacks permission is told their own
workspace does not exist, which is a support ticket every time. Checking membership once in
middleware: it cannot work — the check needs the project row to know *which* workspace to check.

**Consequences** — Every service function takes an `actor` and re-checks access; there is no
"already checked upstream". That repetition is the point, because the failure mode it prevents —
an ownership check present on the read route and missing on delete — is an IDOR, the most common
real-world API vulnerability. `projects.routes.test.ts` asserts all five routes for a non-member, a
viewer and an anonymous caller; a new route without a check should fail those.

---

## ADR-010 — Per-project task numbers, allocated under a row lock
**Date:** 2026-08-05 · **Status:** Accepted

**Context** — Tasks need a short human handle ("API-14"). A uuid is unreadable and a global counter
leaks how much work exists across every workspace. That means a number scoped to a project, which
means computing `max(number) + 1` — the textbook lost update.

**Decision** — `tasks.number integer not null`, with `unique (project_id, number)`. Allocation runs
inside a transaction that first takes `select id from projects where id = $1 for update`.

The lock is on the **project** row, not on tasks. There is no task row to lock for a task that does
not exist yet, and `max()` over a set locks nothing — two transactions would both read 14 and both
try to insert 15.

`insertWithNextNumber` takes a non-optional `client`, so it cannot be called outside a transaction.

**Alternatives** — A Postgres sequence per project: correct and fast, but sequences are schema
objects, so this would mean `CREATE SEQUENCE` per project and cleanup on delete. `insert … select
max+1` and retry on the unique violation: works, and turns a normal write into a retry loop under
any contention. No number at all, using the uuid: no lock needed, and nobody can say a task's name
out loud.

**Consequences** — Task creation serialises per project. That is fine here — contention is per
project and creation is not a hot path — and it would be the first thing to revisit at scale. Gaps
appear when a transaction rolls back after allocating, which is correct: the number was never
really taken, and `tasks.concurrency.db.test.ts` asserts it.

The test suite proves the lock is doing the work: removing the `for update` line makes ten
concurrent creations produce duplicate numbers, and the test fails.
