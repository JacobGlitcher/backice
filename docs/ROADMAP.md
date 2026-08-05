# Roadmap

The curriculum. Work through it in order — each milestone assumes the one before it. Every
milestone lists **what it teaches**, **what to build**, and **done when**, so "am I finished?" has
an answer that isn't a feeling.

Rule: don't pull tools forward. The yellow and red tools in `CLAUDE.md` §3 are locked until their
milestone. Reaching for Prisma or Redis early skips the problem they exist to solve, and then they
are just magic.

---

## Milestone 0 — Skeleton ✅ complete (2026-08-05)

**Teaches:** how a Node service is actually assembled; ESM + TypeScript on Node 24; the difference
between a process and a server.

**Build**
- Root: `docker-compose.yml` (Postgres 16, named volume, healthcheck), `.gitignore`, `.env.example`.
- `server/`: `package.json` (`"type": "module"`), `tsconfig.json` (`strict: true`), `tsx` dev
  script, Vitest config, ESLint + Prettier.
- `app.ts` / `index.ts` split — app has no `listen()`.
- `config/env.ts`: parse `process.env` with Zod and **exit on failure**. A service that boots with
  a missing secret and dies at 3am is worse than one that refuses to start.
- `GET /health` returning `{ status: 'ok' }` — and `GET /health/db` that runs `SELECT 1`.
- `web/`: Vite + React + TS, one page that calls `/health`.
- Decide the domain; record it in `docs/DECISIONS.md` and `README.md`.

**Done when:** `docker compose up -d`, `npm run dev`, and the browser shows the health response.
Deleting a required var from `.env` makes the server refuse to boot with a readable message.

> **Verified.** Both health endpoints answer through the Vite proxy; `npm test` is green (4 tests);
> `npm run typecheck`, `npm run lint` and `npm run build` are clean; migrations are idempotent on
> re-run; removing `JWT_SECRET` (or shortening it below 32 chars) exits 1 with a field-level message.
> Postgres is on host port **5433** — see ADR-007.

---

## Milestone 1 — Database and SQL ✅ complete (2026-08-05)

**Teaches:** schema design, migrations, the `pg` pool, parameterized queries, indexes.

**Build**
- ~~`db/pool.ts` — one pool, correct shutdown.~~ *(done in Milestone 0)*
- ~~`db/migrate.ts` — the runner.~~ *(done in Milestone 0 — read it before writing migration `0002`;
  it is ~80 lines and the transaction-per-file logic is the part worth understanding)*
- Migration `0002`: `users` table — `id uuid pk default gen_random_uuid()`, `email citext unique`,
  `password_hash`, `role`, `created_at timestamptz`.
- Migrations `0003`+ for the tracker tables, with real foreign keys and explicit `on delete` rules:
  `workspaces`, `workspace_members` (composite pk `(workspace_id, user_id)`, a `role` check
  constraint), `projects`, `tasks`, `comments`.
  Decide each `on delete` deliberately — deleting a workspace should cascade to its projects and
  tasks; deleting a user who is assigned to tasks should *not* silently delete their work
  (`set null` on `assignee_id`, `restrict` where a row must not vanish).
- Index the foreign keys you actually filter or join on. Postgres does **not** create them for you.
- `db/seed.ts` — a workspace with two members at different roles, a project, and a handful of tasks,
  written idempotently (`on conflict do nothing`).

**Done when:** migrations run from an empty database, are idempotent on re-run, and you can explain
every foreign key and index you created. Read `docs/DATABASE.md` first.

> **Verified.** `0002`–`0006` apply from an empty database and report "no pending migrations" on
> re-run; `npm run seed` twice produces identical row counts; `npm test` is green twice in a row
> (15 tests, including `src/db/schema.db.test.ts` asserting every `on delete` rule and check
> constraint); typecheck, lint and build are clean. Delete policy and the `workspace_members`
> composite key are recorded in ADR-008. `updated_at` is maintained by a trigger, not a default.

**Drills:** in `psql` — write a join, a `group by` with `count`, a `left join` that finds rows with
no children, and an `EXPLAIN ANALYZE` on a query before and after adding an index.

> The index drill has a target waiting for it: `(project_id, status)` on `tasks` was deliberately
> **not** created. Filter the task list by status, read the plan, add the index, read it again.

---

## Milestone 2 — HTTP layer done properly ✅ complete (2026-08-05)

**Teaches:** routing, middleware composition, validation at the edge, one error contract, status
codes that mean something.

**Build**
- `shared/errors.ts`: `AppError` base + `BadRequestError` `UnauthorizedError` `ForbiddenError`
  `NotFoundError` `ConflictError`, each with a status and a stable `code` string.
- `middleware/error-handler.ts`: the single place errors become responses. Logs 5xx with the stack,
  logs 4xx at debug, never leaks internals to the client in production.
- `middleware/validate.ts`: Zod for `body` / `params` / `query`, returning typed data and a 400 with
  field-level detail.
- Helmet, CORS (explicit origin allowlist from env, `credentials: true`), body size limit, Pino with
  redaction.
- Full CRUD for one non-auth resource, all three layers, matching `docs/ARCHITECTURE.md`.
- Pagination + filtering + sorting on the list endpoint, with the envelope in `docs/API.md`.

**Done when:** every endpoint returns the documented error shape, a malformed body gives a 400 that
says which field, and `docs/API.md` matches the code.

> **Verified.** `modules/projects/` is the reference module — five endpoints through all three
> layers, with `modules/workspaces/` providing the parent lookup. 52 tests green: 42 integration
> against a real database (27 of them for projects) and 10 service unit tests with the repository
> mocked. `validate` is now generic, so `req.query.page` is typed `number` at the handler with no
> cast.
>
> The first four bullets above (`shared/errors.ts`, the error handler, `validate`, Helmet/CORS/Pino)
> landed early, in Milestone 0.

---

## Milestone 3 — Auth ✅ complete (2026-08-05)

**Teaches:** password storage, JWT structure and its limits, the access/refresh split, guards.

**Build**
- Argon2id hashing; register/login. Login must not reveal whether the email exists.
- Access token (short, ~15 min, in memory on the client) + refresh token (long, httpOnly cookie,
  **hash stored in the DB** so it can be revoked).
- `authenticate` middleware → `req.user`; `authorize(...roles)` → 403.
- Ownership checks in services, not middleware, when they need a database read.
- `POST /auth/logout` that actually invalidates the refresh token server-side.
- Rate limit login and register.

**Done when:** you can explain, without notes, why a JWT can't be "logged out" on its own, why the
refresh token is hashed in the database, and why the access token doesn't go in `localStorage`.
Read `docs/SECURITY.md`.

> **Verified.** 95 tests green. Migration `0007` adds `refresh_tokens` (SHA-256 hash, `expires_at`,
> `revoked_at`). Rotation and reuse detection confirmed by hand: replaying a rotated token revokes
> every session for that user. Login answers byte-identically for a wrong password and an unknown
> email, and burns the same CPU either way against a decoy hash. `authenticate` pins `HS256`;
> `TOKEN_EXPIRED` is its own code so the client refreshes instead of logging out. Projects are now
> membership-gated on all five routes — 404 for a non-member, 403 for a viewer (ADR-009).
>
> `authorize(...roles)` is implemented and unit-tested but not mounted: there is no platform-admin
> endpoint yet, and workspace permission goes through `requireMembership` because it needs a read.

---

## Milestone 4 — Testing ✅ complete (2026-08-05)

**Teaches:** the test pyramid where it's real; integration tests against a live database; fixtures.

**Build**
- Vitest projects: `unit` (fast, mocked repositories) and `integration` (real test DB).
- Global setup: run migrations against `*_test`, truncate between tests, close the pool in teardown.
- Supertest coverage for every endpoint: 200/201, 400, 401, 403, 404, and the interesting conflict.
- Test helpers: `createUser()`, `authHeaderFor(user)`.

**Done when:** `npm test` passes from a clean database, twice in a row, in any test order. Read
`docs/TESTING.md`.

> **Verified.** 104 tests green. "In any test order" is now enforced rather than hoped for — both
> Vitest projects run with `sequence.shuffle`, and the suite was run three times shuffled plus twice
> more after `docker compose down -v`. Most of this milestone's infrastructure landed early (the
> project split in Milestone 0, `test/factories.ts` in Milestone 3); what this milestone added was
> the shuffle, `error-handler.test.ts`, and a fix to the `.strict()` rejection path so a rejected
> unknown field names the field instead of returning `path: ""`.

---

## Milestone 5 — Depth ✅ complete (2026-08-05) — picked by need

- ✅ **Transactions** — task numbering. `insertWithNextNumber` takes the project row lock, then
  allocates; `tasks.concurrency.db.test.ts` runs ten concurrent creations and asserts `1..10` with no
  duplicates, then breaks a transaction halfway and asserts the number was released. Deleting the
  `for update` line makes that test fail — verified. ADR-010.
- ✅ **N+1** — comment counts on the task list. `findAllNaive` is kept alongside the real
  implementation so the two can be run against each other: same answers, 1 query versus 1 + N,
  counted by spying on `db.query`. The join is a LEFT JOIN against a grouped subquery, because an
  inner join silently drops every task with no comments.
- ✅ **Observability** — a slow-query log. `db/pool.ts` exports `instrument()`, and `Queryable` is
  structural, so swapping the repositories' default from `pool` to `db` timed every query in the
  codebase without changing a single repository. Parameters are deliberately never logged.
- ⏭️ **File uploads** — skipped. Multipart needs a library (`multer` or `busboy`) that is not in
  `CLAUDE.md` §3, and pulling one in for an exercise is exactly what that rule exists to prevent.
- ⏭️ **Background work** — skipped. Doing it honestly needs a queue, which means Redis, which is
  Phase 2. Faking it with `setTimeout` would teach the wrong lesson.

**The index drill, settled.** `(project_id, status)` was deliberately left out of migration `0005`
and added in `0008`. With 20k rows, `explain analyze` on a status-filtered task list:

```
without it:  Index Scan using idx_tasks_project_id_created_at
               Index Cond: (project_id = $0)
               Filter: (status = 'todo')
               Rows Removed by Filter: 60          ← read and thrown away
with it:     Index Scan using idx_tasks_project_id_status
               Index Cond: ((project_id = $0) AND (status = 'todo'))
```

`Rows Removed by Filter` is the number to watch. It is small here; on a real table it is the whole
difference.

---

## Phase 2 — the yellow tools

Unlock each only when the listed pain is real, not theoretical:

| Tool | Unlock when | Teaches |
| --- | --- | --- |
| **Testcontainers** | managing a test DB by hand is annoying | ephemeral, per-run Postgres |
| **Prisma** | you can write the queries it generates | what an ORM buys and what it hides. Introduce it in **one module only**, keep another on raw SQL, and compare |
| **Redis** | a real hot read path exists, or refresh-token revocation needs to be fast | caching, invalidation, TTLs, sessions |
| **WebSockets** | a feature genuinely needs push | connection state, auth over WS, broadcasting |

## Phase 3 — red

Kafka, Elasticsearch, OpenTelemetry. Don't. Revisit when a concrete requirement forces the issue —
and when it does, the requirement goes in `docs/DECISIONS.md` first.

---

## Working rhythm

1. `/next-lesson` — pick the milestone item.
2. `/explain-like-frontend <concept>` — get the idea before the code.
3. Build the first instance of a pattern with the assistant, using the matching skill.
4. **Build the second one yourself**, then `/review-backend`. This step is the whole point.
5. Update `docs/API.md` / `docs/DECISIONS.md` in the same change.