# Roadmap

The curriculum. Work through it in order — each milestone assumes the one before it. Every
milestone lists **what it teaches**, **what to build**, and **done when**, so "am I finished?" has
an answer that isn't a feeling.

Rule: don't pull tools forward. The yellow and red tools in `CLAUDE.md` §3 are locked until their
milestone. Reaching for Prisma or Redis early skips the problem they exist to solve, and then they
are just magic.

---

## Milestone 0 — Skeleton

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

---

## Milestone 1 — Database and SQL

**Teaches:** schema design, migrations, the `pg` pool, parameterized queries, indexes.

**Build**
- `db/pool.ts` — one pool, correct shutdown.
- `db/migrate.ts` — reads `db/migrations/*.sql` in order, tracks applied ones in a
  `schema_migrations` table, runs each inside a transaction. ~60 lines. Write it yourself; the
  concept is the point.
- Migration `0001`: `users` table — `id uuid pk default gen_random_uuid()`, `email citext unique`,
  `password_hash`, `role`, `created_at timestamptz`.
- Migrations for the domain's core tables, with real foreign keys and `on delete` rules.
- `db/seed.ts`.

**Done when:** migrations run from an empty database, are idempotent on re-run, and you can explain
every foreign key and index you created. Read `docs/DATABASE.md` first.

**Drills:** in `psql` — write a join, a `group by` with `count`, a `left join` that finds rows with
no children, and an `EXPLAIN ANALYZE` on a query before and after adding an index.

---

## Milestone 2 — HTTP layer done properly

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

---

## Milestone 3 — Auth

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

---

## Milestone 4 — Testing

**Teaches:** the test pyramid where it's real; integration tests against a live database; fixtures.

**Build**
- Vitest projects: `unit` (fast, mocked repositories) and `integration` (real test DB).
- Global setup: run migrations against `*_test`, truncate between tests, close the pool in teardown.
- Supertest coverage for every endpoint: 200/201, 400, 401, 403, 404, and the interesting conflict.
- Test helpers: `createUser()`, `authHeaderFor(user)`.

**Done when:** `npm test` passes from a clean database, twice in a row, in any test order. Read
`docs/TESTING.md`.

---

## Milestone 5 — Depth (pick by need, in any order)

- **Transactions** — a multi-table write that must be atomic. Deliberately break it halfway and
  watch the rollback. Learn what a race condition looks like and fix it with `SELECT … FOR UPDATE`.
- **N+1** — build one, see it in the logs, fix it with a join or a batched `WHERE id = ANY($1)`.
- **File uploads** — multipart, size/type limits, storage off the request path.
- **Background work** — something slow moved out of the request cycle.
- **Observability** — request ids threaded through logs; a slow-query log.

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