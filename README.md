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

🚧 **Documentation and AI playbooks only.** No code yet. The next session bootstraps the
skeleton — see `docs/ROADMAP.md`, Milestone 0.

**Domain: not yet chosen.** Decide it in Milestone 0 and record it in `docs/DECISIONS.md`.
Leading candidate is a job board (users · companies · postings · applications).

## Stack

Node 24 · TypeScript · Express 5 · PostgreSQL 16 · `pg` (raw SQL, no ORM) · Zod · Argon2 · JWT ·
Helmet · CORS · Pino · Vitest · Supertest — with Testcontainers, Prisma, Redis and WebSockets held
back until the fundamentals are solid. Full list and phasing: `CLAUDE.md` §3.

The constraint that matters: **raw SQL until SQL is comfortable.** An ORM before then hides exactly
the thing being learned.

## Getting started

Nothing to run yet. Once Milestone 0 is done:

```bash
docker compose up -d          # Postgres on :5432
cd server && npm install && npm run migrate && npm run dev    # API on :4000
cd web    && npm install && npm run dev                       # UI  on :5173
```

Prerequisites: Node 24+, Docker, and optionally `psql` for poking at the database by hand.

## Documentation

| Doc | What's in it |
| --- | --- |
| [`CLAUDE.md`](./CLAUDE.md) | How AI assistants must work here — rules, stack policy, teaching contract |
| [`docs/ROADMAP.md`](./docs/ROADMAP.md) | The curriculum: milestones, what each one teaches, how to know it's done |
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