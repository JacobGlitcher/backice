---
name: scaffold-project
description: Creates the initial repo skeleton for this backend learning project — docker-compose Postgres, server/ (Node 24 + TypeScript + Express 5 + pg + Zod + Pino + Vitest), web/ (Vite + React), env validation, migration runner, and a /health endpoint. Use once, at the very first implementation session, when the repo contains only docs. Triggers on "set up the project", "scaffold", "bootstrap", "Milestone 0", "there's no package.json yet".
---

# Scaffold the project

Run this **once**. It creates the layout every doc in `docs/` already assumes. Verify first that
`server/package.json` does not exist — if it does, stop and ask; this skill does not migrate an
existing setup.

Read `docs/ARCHITECTURE.md` and `docs/ROADMAP.md` Milestone 0 before starting.

## Order of work

Do these in order and verify each before moving on. A broken step compounds.

### 1. Decide the domain (blocking)

Ask the owner to choose, offering the job-board recommendation from `CLAUDE.md` §9. Record the
answer in `docs/DECISIONS.md` (replace ADR-006) and `README.md`. Everything downstream — table
names, module names — depends on it. Don't guess.

### 2. Root

Git is already initialized and `.gitignore` already exists — do not recreate either. Extend
`.gitignore` only if a new tool needs it.

- `.env.example` — every variable, placeholder values, committed (`.gitignore` un-ignores it
  explicitly; all other `.env.*` files are ignored)
- `docker-compose.yml`:

```yaml
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: app
      POSTGRES_DB: app
    ports: ['5432:5432']
    volumes: ['pgdata:/var/lib/postgresql/data']
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U app']
      interval: 5s
      retries: 10
volumes: { pgdata: }
```

Create `app_test` too — simplest is an init script in `./docker/init/01-test-db.sql` mounted at
`/docker-entrypoint-initdb.d/` containing `create database app_test;`.

Run `docker compose up -d` and confirm the container is healthy before continuing.

### 3. `server/`

`package.json` with `"type": "module"`, and these scripts:

```json
{
  "dev": "tsx watch src/index.ts",
  "build": "tsc -p tsconfig.json",
  "start": "node dist/index.js",
  "typecheck": "tsc --noEmit",
  "lint": "eslint .",
  "migrate": "tsx src/db/migrate.ts up",
  "migrate:status": "tsx src/db/migrate.ts status",
  "seed": "tsx src/db/seed.ts",
  "test": "vitest run",
  "test:watch": "vitest"
}
```

Dependencies: `express@^5 pg zod argon2 jsonwebtoken helmet cors cookie-parser pino pino-http express-rate-limit`
Dev: `typescript tsx vitest supertest @types/node @types/express @types/pg @types/jsonwebtoken @types/cors @types/cookie-parser @types/supertest eslint prettier pino-pretty`

Install with the latest of each — do not pin from memory.

`tsconfig.json`: `"module": "nodenext"`, `"moduleResolution": "nodenext"`, `"target": "es2023"`,
`"strict": true`, `"noUncheckedIndexedAccess": true`, `"outDir": "dist"`, `"rootDir": "src"`.
Remember: relative imports need the `.js` extension.

Then create, in this order:

**`src/config/env.ts`** — Zod-parse `process.env`; on failure print the issues and
`process.exit(1)`. Export the typed object. `NODE_ENV`, `PORT`, `DATABASE_URL`, `JWT_SECRET`
(min 32 chars), `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `CORS_ORIGINS`, `LOG_LEVEL`.

**`src/config/logger.ts`** — Pino, `pino-pretty` transport when `NODE_ENV === 'development'`,
`redact: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token']`.

**`src/db/pool.ts`** — single `pg.Pool` per `docs/DATABASE.md`.

**`src/shared/errors.ts`** — `AppError` + `BadRequest`/`Unauthorized`/`Forbidden`/`NotFound`/`Conflict`.

**`src/middleware/error-handler.ts`** — four parameters. `AppError` → its status/code/message.
Anything else → log the stack, return generic `INTERNAL` 500. `ZodError` → 400 `VALIDATION_ERROR`
with `details` mapped from `error.issues`.

**`src/middleware/not-found.ts`** — 404 `NOT_FOUND`.

**`src/middleware/validate.ts`** — `validate({ body?, params?, query? })`, assigns the parsed values
back so handlers get typed data.

**`src/app.ts`** — builds and exports the app, **no `listen()`**. Middleware in the order given in
`docs/ARCHITECTURE.md`; get this right the first time.

**`src/index.ts`** — reads `env.PORT`, calls `listen`, handles `SIGTERM`/`SIGINT` with a graceful
shutdown that closes the server then `pool.end()`.

**`src/db/migrate.ts`** — the runner. `schema_migrations` table; read `db/migrations/*.sql` sorted
by filename; apply anything unapplied, each in its own transaction; support `up` and `status`.
Keep it under ~80 lines — this is a teaching artifact, so favour clarity over features.

**`src/db/migrations/0001_init.sql`** — `create extension if not exists citext;` plus the
`schema_migrations` table if the runner doesn't create it itself.

**`GET /health`** and **`GET /health/db`** as described in `docs/API.md`.

**`vitest.config.ts`** — projects for `unit` and `integration` per `docs/TESTING.md`; integration
uses `test/setup-integration.ts` and no parallelism.

Write one Supertest test for `/health` to prove the wiring works.

### 4. `web/`

`npm create vite@latest web -- --template react-ts`, then strip it down: delete the demo CSS and
assets. Add:

- `src/lib/api.ts` — one `fetch` wrapper: base URL from `import.meta.env.VITE_API_URL`,
  `credentials: 'include'`, JSON handling, and throwing a typed error built from the API's
  `{ error: { code, message } }` shape.
- `src/App.tsx` — calls `/health` and renders the result. That's all.
- Vite dev-server proxy for `/api` → `http://localhost:4000` so cookies are same-origin in dev.

Resist adding anything else. Router, state library, and styling are out of scope until a milestone
actually needs them.

### 5. Verify, then update the docs

```bash
docker compose up -d
cd server && npm install && npm run migrate && npm run typecheck && npm test && npm run dev
cd ../web && npm install && npm run dev
```

Check: `/health` returns ok in the browser through the UI; removing `JWT_SECRET` from `.env` makes
the server refuse to boot with a readable error.

Then update `CLAUDE.md` §2 to say the skeleton exists, confirm §6's commands match reality, and tick
Milestone 0 in `docs/ROADMAP.md`.

## What to explain while doing this

Per the teaching contract in `CLAUDE.md` §4, cover briefly as they come up:

- Why `app.ts` and `index.ts` are separate files (Supertest needs an app that never listens).
- Why env validation crashes the process instead of defaulting.
- Why middleware order is what it is — especially CORS before auth.
- Why the migration runner is 80 lines of our own code instead of a library.

## Don't

- Don't add a library outside `CLAUDE.md` §3.
- Don't build domain endpoints here — Milestone 0 is skeleton only.
- Don't add a Dockerfile for the app, CI, or deployment config. Later, deliberately.
- Don't set up path aliases beyond a simple `@/*` unless asked; they complicate `nodenext` builds.