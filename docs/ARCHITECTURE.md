# Architecture

## The one rule

```
HTTP  →  route  →  service  →  repository  →  PostgreSQL
```

Each layer talks **only** to the one below it. No skipping, no reaching sideways, no calling back
up. If you find yourself wanting to break this, the design is wrong somewhere else.

| Layer | Knows about | Must not know about |
| --- | --- | --- |
| **route** | `req`, `res`, HTTP status codes, Zod schemas | SQL, `pg`, password hashing |
| **service** | business rules, other services, repositories | `req`/`res`, status codes, SQL |
| **repository** | SQL, the `pg` pool, row→entity mapping | business rules, HTTP |

Why it matters: a service you can call from a script, a job, or a WebSocket handler — without
faking a request object — is a service you can test and reuse. The moment `res` leaks into business
logic, that stops being true. This is the same argument as keeping React components free of fetch
logic; it's just applied one layer down.

## Folder layout

```
server/src/
├── index.ts                  process entry: start server, handle signals
├── app.ts                    builds the Express app (no listen) — tests import this
├── config/
│   ├── env.ts                Zod-validated process.env, exported as a typed object
│   └── logger.ts             configured Pino instance
├── db/
│   ├── pool.ts               the single pg.Pool
│   ├── migrate.ts            migration runner
│   ├── migrations/           0001_create_users.sql, ...
│   └── seed.ts               dev data
├── middleware/
│   ├── error-handler.ts      the ONLY place an error becomes a response
│   ├── not-found.ts          404 fallthrough
│   ├── authenticate.ts       verifies JWT, sets req.user
│   ├── authorize.ts          role / ownership checks
│   └── validate.ts           Zod → 400, returns typed data
├── modules/                  one folder per resource — the unit of the codebase
│   └── users/
│       ├── users.routes.ts
│       ├── users.service.ts
│       ├── users.repository.ts
│       ├── users.schemas.ts      Zod schemas + inferred types
│       ├── users.types.ts        domain entities
│       └── users.test.ts
├── shared/
│   ├── errors.ts             AppError and friends
│   ├── http.ts               response helpers, pagination envelope
│   └── types.ts              Express type augmentation (req.user)
└── routes.ts                 mounts every module router under /api/v1
```

**Feature folders, not type folders.** Everything about users lives in `modules/users/`. When you
delete a feature you delete one directory. `middleware/` and `shared/` are the exceptions — they
are genuinely cross-cutting.

## Request lifecycle

Middleware order is not cosmetic. This is the order, and the reasons:

```
1. helmet()                 security headers, before anything can respond
2. cors()                   must answer OPTIONS preflight before auth rejects it
3. express.json()           body parsing, with a size limit
4. cookieParser()           refresh-token cookie
5. pinoHttp()               assigns req.id; everything downstream logs with it
6. rateLimit                cheap rejection before touching the DB
7. router  ──────────────►  validate → authenticate → authorize → handler
8. notFound                 no route matched
9. errorHandler             4 args — Express identifies it by arity
```

Two ordering bugs to know, because both are common and both are confusing:

- **CORS after auth** → the browser's preflight `OPTIONS` (which carries no `Authorization` header)
  gets a 401, and the real request never fires. You see a CORS error for an auth bug.
- **Logging after the router** → errors thrown in handlers are never logged with their request id,
  and you debug blind.

The error handler must have exactly four parameters (`err, req, res, next`). Express distinguishes
error middleware by function arity; drop `next` and it silently becomes normal middleware.

Express 5 forwards rejected promises from async handlers to the error handler automatically. Don't
wrap handlers in `asyncHandler` — that's a v4 workaround.

## Where a piece of logic goes

| The logic is… | It belongs in… |
| --- | --- |
| "is this input well-formed?" | Zod schema, applied by `validate` middleware |
| "does this user exist?" | service (asks the repository, throws `NotFoundError`) |
| "may this user do this?" | `authorize` middleware for role checks; service for ownership checks that need a DB read |
| "what status code?" | the error class + error handler, never the route body |
| "how do I read/write this row?" | repository |
| "these two writes must both happen" | service, opening a transaction and passing the client down |

## Testing seams the layering buys you

- `app.ts` exports the app without calling `listen()`, so Supertest can drive it in-process — no
  port, no race conditions, no cleanup.
- Services take their repository as a plain import; unit tests mock the module. Route tests don't
  mock anything below the HTTP boundary — they hit a real test database.
- The `pg.Pool` is created once in `db/pool.ts`. Tests import it to truncate tables and to close it
  in a global teardown, otherwise Vitest hangs on open handles.

## What is deliberately absent

No dependency injection container, no repository interfaces, no CQRS, no event bus, no `BaseService`
class. Direct imports and plain functions. This codebase is small enough that indirection costs
more than it returns — and the abstractions are far easier to appreciate later, once something has
actually hurt without them.