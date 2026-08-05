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

## ADR-006 — Domain: undecided
**Date:** 2026-08-05 · **Status:** Open — decide in Milestone 0

**Context** — The curriculum needs a domain with genuine roles, ownership rules, list/search
endpoints, and a plausible need for caching and realtime later.

**Decision** — *Pending.* Recommendation: a job board (users, companies, postings, applications).
Alternatives considered: a task tracker (good permissions, dull queries), e-commerce (great for
transactions, large surface area), a social feed (great for caching problems, weak on authorization).

**Consequences** — Until this is decided, all code examples in `docs/` are illustrative only and use
a generic `users` / `projects` / `tasks` shape. Replace this entry with the real decision, and
update `README.md` and `CLAUDE.md` §9.