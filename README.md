# backend-practice

A real-world-shaped backend project, built to learn backend engineering properly — not a tutorial
todo app, and not a framework tour.

**Who this is for:** me. Frontend developer, ~6 years, comfortable with TypeScript, HTTP, async and
tooling. What I don't have is the backend half: schema design, SQL, auth, transactions, logging,
testing against a real database, and the operational instincts that go with them.

**The shape of the project:** a substantial Express + PostgreSQL API, plus the thinnest possible
React UI to drive it. The UI exists so the API is exercised by a real client instead of curl. It is
intentionally ugly.

---

## Status

✅ **Milestones 0–3 complete.** Postgres in Docker; an Express 5 + TypeScript API with validated
config, structured logging, a migration runner and health endpoints; seven migrations building the
full tracker schema with deliberate foreign key delete rules ([ADR-008](./docs/DECISIONS.md)); a
`projects` module through all three layers with pagination, filtering and sorting; and argon2id auth
with an access/refresh token split, rotation, reuse detection and membership-based authorization
([ADR-009](./docs/DECISIONS.md)); tasks and comments, with per-project numbering allocated under a
row lock ([ADR-010](./docs/DECISIONS.md)) and comment counts via one join instead of an N+1. 130
tests, shuffled. **Phase 1 is done** — Phase 2 (Testcontainers, Prisma, Redis, WebSockets) is
deliberately not started.

**Domain: a task / project tracker** — users · workspaces · memberships · projects · tasks ·
comments. Permission lives on the *membership* row, so "may this user edit this task?" is a join,
not a flag. Reasoning in [ADR-006](./docs/DECISIONS.md).

## Stack

Node 24 · TypeScript · Express 5 · PostgreSQL 16 · `pg` (raw SQL, no ORM) · Zod · Argon2 · JWT ·
Helmet · CORS · Pino · Vitest · Supertest — with Testcontainers, Prisma, Redis and WebSockets held
back until the fundamentals are solid. Full list and phasing: `CLAUDE.md` §3.

The constraint that matters: **raw SQL until SQL is comfortable.** An ORM before then hides exactly
the thing being learned.

## Getting started

Prerequisites: Node 24+, Docker, and optionally `psql` for poking at the database by hand.

```bash
cp .env.example .env          # then set JWT_SECRET to 32+ random characters:
                              #   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"

cd server && npm install && npm run migrate && npm run seed && npm run dev    # API on :4000
cd web    && npm install && npm run dev                                      # UI  on :5173
```

**You do not need to start Postgres yourself.** `dev`, `test`, `migrate` and `seed` each have an npm
`pre` hook that runs `docker compose up -d --wait` and blocks until the container reports healthy —
about a second when it is already running. Docker itself has to be running; everything else is
handled. `docker compose up -d` by hand still works if you prefer it.

The seed creates the `acme` workspace with three members at different roles, two projects and eight
tasks — enough to write a real join against. Fixture accounts are `ada@example.com`,
`grace@example.com` and `linus@example.com`, all with the password `dev-password-123` (they exist
only locally; the seed refuses to run against production).

Open the UI: health, a sign-in form, and a projects panel. Log in as `ada@example.com` /
`dev-password-123`. The Vite dev server proxies the API, so everything is same-origin locally —
which is what lets the `SameSite=Strict` refresh cookie work in development.

Worth doing once in the browser console while signed in: `document.cookie`. The refresh token is not
there, because it is `httpOnly` — that is the whole reason it isn't in `localStorage`.

> **Port 5433, not 5432.** A locally installed PostgreSQL already owns `127.0.0.1:5432` on this
> machine. Docker would bind `0.0.0.0:5432` without complaining and every connection would silently
> reach the *other* server — the symptom is `role "app" does not exist`. See
> [ADR-007](./docs/DECISIONS.md).

Check it works:

```bash
curl localhost:4000/health        # {"status":"ok","uptime":3}
curl localhost:4000/health/db     # {"status":"ok","database":"up","latencyMs":17}
cd server && npm test             # unit + integration suites
```

Environment lives in one **repo-root `.env`**. `server/src/config/env.ts` is the only file that
reads it, it validates with Zod, and it exits rather than booting half-configured — try shortening
`JWT_SECRET` and starting the server to see the failure it is there to prevent.

Reset the database completely:

```bash
docker compose down -v && docker compose up -d && cd server && npm run migrate
```

## Documentation

| Doc | What's in it |
| --- | --- |
| [`CLAUDE.md`](./CLAUDE.md) | How AI assistants must work here — rules, stack policy, teaching contract |
| [`docs/ROADMAP.md`](./docs/ROADMAP.md) | The curriculum: milestones, what each one teaches, how to know it's done |
| [`docs/PHASE-1-TOOLS.md`](./docs/PHASE-1-TOOLS.md) | **Start here to study.** Each Phase 1 tool: its job, the file where it earns it, and how to make it fail |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Layers, request lifecycle, where code goes |
| [`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md) | Naming, error handling, module style |
| [`docs/API.md`](./docs/API.md) | The API contract — response shapes, status codes, endpoint list |
| [`docs/DATABASE.md`](./docs/DATABASE.md) | Schema conventions, migrations, indexes, transactions |
| [`docs/TESTING.md`](./docs/TESTING.md) | What to test at which layer, and how |
| [`docs/SECURITY.md`](./docs/SECURITY.md) | Hashing, tokens, headers, CORS, rate limiting |
| [`docs/GLOSSARY.md`](./docs/GLOSSARY.md) | Backend vocabulary, explained via frontend equivalents |
| [`docs/DECISIONS.md`](./docs/DECISIONS.md) | Why things are the way they are |

## How to use this repo with an AI assistant

The repo ships ten skills in `.claude/skills/`. They are task playbooks — the assistant loads one
when the task matches, so you get the same checklist every time instead of whatever it improvises.

```
/next-lesson              start a study session, pick the next milestone
/add-endpoint             add an HTTP endpoint through all layers, with tests
/add-migration            change the schema safely
/write-sql                write or review a query
/write-api-test           add Supertest coverage
/implement-auth           anything with passwords, tokens or guards
/debug-api                an endpoint misbehaves
/review-backend           review a diff before calling it done
/explain-like-frontend    "what is X, in terms I already know"
/scaffold-project         create the skeleton (once)
```

Two habits that make this work:

- **Ask for the concept before the code.** `/explain-like-frontend transactions` then build.
- **Write the second one yourself.** Have the assistant build the first endpoint of a kind; write
  the next one and ask for `/review-backend`. That's where the learning actually happens.