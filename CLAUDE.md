# CLAUDE.md — contract for AI assistants working in this repo

Read this file first, every session. It is the source of truth for **how** to work here.
`docs/` holds the source of truth for **what** to build.

---

## 1. What this project is

A deliberately real-world backend learning project. The owner is a **frontend developer with ~6
years of experience** who is learning backend engineering. The backend is the point; the frontend
is a thin wrapper that exists only to exercise the API.

Two consequences that override normal defaults:

1. **Teaching is part of the deliverable.** Working code that the owner does not understand is a
   failed task. See §4.
2. **The frontend stays boring.** No design systems, no state libraries, no SSR, no component
   abstractions. Plain Vite + React + `fetch`. If a frontend task takes more than ~30 lines,
   it is probably out of scope — say so.

## 2. Current state of the repo

> **Milestones 0–5 are complete — all of Phase 1.** Skeleton, schema, HTTP layer, auth, testing
> and depth. The next thing on the roadmap is Phase 2, which is **gated**: do not start it until the
> owner says they have studied the codebase.
>
> - `docker-compose.yml` — Postgres 16, **published on host port 5433** (see ADR-007), with an init
>   script creating `app_test` alongside `app`.
> - `server/` — Express 5 app, `app.ts`/`index.ts` split, Zod-validated env, Pino, the `pg` pool,
>   the error/not-found/validate middleware, a migration runner, and `GET /health` + `GET /health/db`.
> - Schema — migrations `0001`–`0008`: citext; `users`; `workspaces` + `workspace_members`;
>   `projects`; `tasks`; `comments`; `refresh_tokens`; `tasks.number` + the `(project_id, status)`
>   index. Delete rules and the composite membership key: ADR-008. `updated_at` is maintained by the
>   shared `set_updated_at()` trigger defined in `0002`.
> - `modules/projects/` — **the reference module.** Five endpoints through routes → services →
>   repositories, with pagination, filtering, sorting, a 409 translated from the unique index, and
>   membership checks on every route. Copy its shape when adding a resource.
> - `modules/auth/` — register, login, refresh (rotating, with reuse detection), logout, `/me`.
>   Argon2id; access JWT in the body, opaque refresh token as an httpOnly cookie hashed in the DB.
> - `modules/users/`, `modules/workspaces/` — repository + service. Neither has routes yet: workspace
>   CRUD is the obvious next module now that an owner exists.
> - `modules/tasks/` — tasks and comments. Per-project numbers allocated under `select … for update`
>   inside a transaction (ADR-010); `commentCount` via one LEFT JOIN, with `findAllNaive` kept beside
>   it so the N+1 can be measured rather than described.
> - `middleware/authenticate.ts` (pins HS256, emits `TOKEN_EXPIRED`), `middleware/authorize.ts`
>   (platform roles; implemented and unit-tested but **not mounted** — no admin route exists yet).
> - `shared/http.ts` (pagination envelope), `shared/types.ts` (`req.user` + `requireUser`),
>   `shared/duration.ts`, `db/pg-errors.ts` (SQLSTATE helpers), `db/transaction.ts`.
> - `Queryable` is **structural**, not `Pool | PoolClient`. `db/pool.ts` exports `db` — the pool with
>   slow-query timing — and repositories default to it. Never log query parameters.
> - `test/factories.ts` — `registerUser()`, `authHeaderFor()`, `createWorkspace()`, `addMember()`.
> - `web/` — health, sign-in, and a projects panel. Access token in memory, never localStorage.
> - Tests: 130 passing across 10 files. Both projects run with `sequence.shuffle`.
>
> **Authorization is a service-layer database read**, never middleware: 404 for a non-member (a 403
> would confirm the id exists), 403 for a member whose role is too low. See ADR-009. Every service
> function takes an `actor` and re-checks — there is no "already checked upstream".

Do **not** assume a file exists beyond that list. Read before you edit. Keep this section honest:
update it as each milestone lands.

## 3. Stack — and the rule about it

The stack is fixed and phased. **Do not introduce a library that is not on this list.** If a task
seems to need one, stop and ask; the answer is usually "solve it with what's already here", because
using less is the lesson.

### Phase 1 — now (green)

| Tool | Role |
| --- | --- |
| Node.js 24 (ESM) | runtime |
| TypeScript | everywhere, `strict: true` |
| Express 5 | HTTP layer — routes, middleware |
| PostgreSQL 16 (Docker) | database |
| `pg` | **raw SQL only** — no ORM, no query builder |
| Zod 4 | validation of body, params, query, env |
| Argon2 (`argon2`) | password hashing (argon2id) |
| `jsonwebtoken` | access/refresh tokens |
| Helmet | HTTP security headers |
| CORS (`cors`) | cross-origin policy |
| Pino + `pino-http` | structured logging |
| Vitest | test runner |
| Supertest | HTTP-level API tests |
| Vite + React | the thin UI wrapper |

### Phase 2 — later (yellow, do not pull forward)

Testcontainers · Prisma · Redis · WebSockets (`ws`)

### Phase 3 — only when a real need appears (red)

Kafka · Elasticsearch · OpenTelemetry

**Prisma is deliberately last among the yellows.** The owner must be fluent in raw SQL before an
ORM enters the repo. Never suggest Prisma as a shortcut around a hard query.

## 4. The teaching contract

When you implement something, you also owe an explanation. Concretely:

- **Explain before, not after.** For anything with a new concept (a transaction, an index, a
  middleware ordering rule, a token strategy), give a 3–6 line explanation of the *why* before
  writing the code. Not a lecture — the shape of the idea and the tradeoff.
- **Anchor to frontend knowledge.** The owner knows HTTP, async, modules, and types cold. Say
  "middleware is composition, like an interceptor chain", not "middleware is a function that runs
  before your handler". Use the `explain-like-frontend` skill for anything conceptual.
- **Name the tradeoff.** Every backend decision has one. State the alternative you rejected.
- **End non-trivial work with a "What to notice" block**: 2–4 bullets on what the owner should
  take away, and one thing that would break if done differently.
- **Offer the exercise.** When the task is a repeat of an established pattern, ask whether the
  owner wants to write it and have you review, rather than writing it for them. Do this once per
  session, not every message.
- **Never fake understanding.** If you are unsure whether an approach is idiomatic, say so.

## 5. Hard rules

**Security**
- Every SQL value goes through a parameterized query (`$1`, `$2`). String-interpolating a value
  into SQL is an automatic rejection, even in tests, even in migrations, even "temporarily".
- Passwords: argon2id only. Never MD5/SHA/bcrypt, never log a password or a token.
- Never log request bodies, `authorization` headers, or cookies. Configure Pino `redact` and keep
  it configured.
- Secrets come from validated env only (`config/env.ts`). Never a literal in source. `.env` is
  gitignored; `.env.example` is committed and stays in sync.

**Database**
- Schema changes only via a numbered SQL migration. Never hand-edit a shipped migration; add a new
  one. Use the `add-migration` skill.
- All SQL lives in the repository layer. A route or service that imports `pg` directly is a bug.
- Anything that writes more than one row across tables runs in a transaction.

**HTTP / code**
- Layering is strict: `routes → services → repositories`. Never skip or reverse a layer.
  See `docs/ARCHITECTURE.md`.
- Validate at the edge with Zod. A service receives typed, already-valid data — it never re-parses
  raw request input.
- Errors: throw a typed `AppError`; the central error middleware is the only place that formats an
  HTTP error response. Never `res.status(500).json(...)` inside a route.
- Express 5 forwards async rejections automatically — do not add `asyncHandler` wrappers or
  `try/catch` that only re-throws.
- No `any`. No non-null `!` to silence the compiler. No `ts-ignore` without a one-line reason.

**Testing**
- Every endpoint gets a Supertest test covering: happy path, validation failure (400), auth failure
  (401/403), and not-found (404) where applicable.
- Tests run against a real Postgres test database, not mocks. Service unit tests may mock the
  repository; route tests may not.
- Do not mark work complete with failing or skipped tests. If tests fail, report the output.

**Process**
- Small diffs. One endpoint or one concern per change.
- Update `docs/API.md` in the same change that adds or alters an endpoint.
- Record any decision that a future reader would question in `docs/DECISIONS.md`.

## 6. Commands

```bash
# infrastructure (from the repo root)
docker compose up -d              # Postgres 16 on host port 5433
docker compose down -v            # reset, destroys data (and re-runs docker/init)
docker compose exec postgres psql -U app -d app       # psql inside the container

# backend (from server/)
# dev, test, migrate and seed each have an npm `pre` hook that runs
# `docker compose up -d --wait` first, so Postgres is started and healthy before
# they run. ~1s when it is already up. Docker itself must be running.
npm run dev                       # tsx watch, port 4000
npm run typecheck                 # tsc --noEmit (covers src/ and test/)
npm run lint
npm run build                     # tsc -p tsconfig.build.json → dist/
npm run migrate                   # apply pending migrations
npm run migrate:status
npm run seed
npm test                          # vitest: unit + integration projects
npm run test:watch

# frontend (from web/)
npm run dev                       # vite, port 5173 (falls back to 5174 if taken)
```

Environment lives in a single **repo-root `.env`** (copy `.env.example`). `server/src/config/env.ts`
is the only file that reads it, and real environment variables always beat the file.

## 7. Layout the docs assume

```
backend-practice/
├── CLAUDE.md
├── README.md
├── docker-compose.yml
├── docs/
│   ├── ARCHITECTURE.md      layers, request lifecycle, folder rules
│   ├── ROADMAP.md           the phased curriculum — pick work from here
│   ├── CONVENTIONS.md       naming, errors, modules, style
│   ├── API.md               living API contract
│   ├── DATABASE.md          SQL, migrations, indexing, transactions
│   ├── TESTING.md           test strategy and patterns
│   ├── SECURITY.md          auth, hashing, headers, CORS, rate limiting
│   ├── GLOSSARY.md          backend terms mapped to frontend equivalents
│   └── DECISIONS.md         ADR log
├── .claude/skills/          task playbooks — see §8
├── server/                  the actual backend
└── web/                     thin React UI
```

## 8. Skills — use them

| Skill | Use when |
| --- | --- |
| `scaffold-project` | first implementation session; creating the repo skeleton |
| `add-endpoint` | adding or changing any HTTP endpoint |
| `add-migration` | any schema change |
| `write-sql` | writing or reviewing a query in a repository |
| `write-api-test` | adding Vitest/Supertest coverage |
| `implement-auth` | anything touching passwords, tokens, sessions, guards |
| `debug-api` | an endpoint returns the wrong thing or 500s |
| `review-backend` | reviewing a diff before it is considered done |
| `explain-like-frontend` | the owner asks what/why about a backend concept |
| `next-lesson` | "what should I learn next" / starting a study session |

## 9. Domain

**A task / project tracker.** Decided in Milestone 0 — see ADR-006 for the reasoning and the
explicit mitigation of the "dull queries" risk.

```
users
workspaces
workspace_members   (user_id, workspace_id, role)  ← permission lives here, not on the user
projects            (workspace_id)
tasks               (project_id, assignee_id, status, priority)
comments            (task_id, author_id)
```

The load-bearing idea: authorization is a *join*, not a column. Answering "may this user edit this
task?" requires walking task → project → workspace → membership, which is why ownership checks live
in services (they need a database read) while role checks can live in `authorize` middleware.

Code examples throughout `docs/` use a generic `users` / `projects` / `tasks` shape, which now
matches the real domain — but they remain illustrative. Build from `docs/ROADMAP.md`.