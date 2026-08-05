# Phase 1 — what each tool actually does here

The thirteen green tools from `CLAUDE.md` §3, now that all of them are exercised by real code.

This is a **reading guide**, not a tutorial. Each entry says what the tool is for, the exact file
where it earns its place in this repo, the decision that would have been wrong, and one thing to try
in order to see it fail. Read it with the files open.

Order is roughly "outermost to innermost": how a request arrives, how it is checked, how it reaches
the database, and how you know any of it works.

---

## Node.js 24 (ESM)

**Role:** the runtime. Nothing more exotic than that — but the module system is a real choice.

**Where:** `server/package.json` (`"type": "module"`), and every relative import in the codebase.

The thing to notice: imports end in `.js` even though the files are `.ts`.

```ts
import { pool } from './pool.js';   // the file on disk is pool.ts
```

That looks wrong and isn't. TypeScript's `nodenext` resolution compiles to real ESM, and real ESM
requires the *emitted* filename. TypeScript deliberately does not rewrite the specifier. You get used
to it in about a day.

Two Node built-ins are used where a dependency would be normal:

- `process.loadEnvFile()` in `config/env.ts` — no `dotenv`. Crucially it does **not** overwrite
  variables that are already set, so a real environment beats the file. That precedence is what lets
  the test setup point at `app_test` by setting `process.env.DATABASE_URL` first.
- `node:crypto` in `auth.service.ts` — `randomBytes(32)` for refresh tokens, `createHash('sha256')`
  for storing them.

**Try it:** rename an import to drop the `.js`. `npm run typecheck` fails immediately with a
resolution error — the compiler is enforcing the runtime's rule, not its own.

---

## TypeScript

**Role:** the type system, at `strict: true`, with two extra flags that do most of the work.

**Where:** `server/tsconfig.json`, and every file.

The flags worth knowing:

- **`noUncheckedIndexedAccess`** — `rows[0]` is `T | undefined`, not `T`. This is correct: a query
  that "should" return a row is an assumption. It is also why `firstRow()` exists in `db/seed.ts` and
  `only()` in `schema.db.test.ts` — turning a possible `TypeError` several lines later into a
  sentence at the point of failure. `CLAUDE.md` §5 bans `!` precisely so this flag can't be silenced.
- **`verbatimModuleSyntax`** — `import type` must be written explicitly. Annoying for a week, then
  it means you can tell at a glance which imports survive compilation.

The two places types are doing real safety work rather than documentation:

1. **`users.types.ts`** — `User` and `UserWithPasswordHash` are separate types, not one type with an
   optional field. A function returning `User` *cannot* carry a hash. Leaking one requires
   deliberately reaching for the other type, which is visible in review.
2. **`middleware/validate.ts`** — generic over its schemas, so `req.query.page` is a `number` at the
   handler. The version that returned Express's defaults needed a cast in every handler, and a cast
   survives the schema changing underneath it.

**Try it:** in `projects.repository.ts`, change `archived_at: Date | null` to `Date`. Nothing at that
line breaks; `toProject` breaks, because `?.toISOString() ?? null` becomes provably redundant. That's
the type system finding a lie two files away from where you told it.

---

## Express 5

**Role:** the HTTP layer — routing, and middleware composition.

**Where:** `src/app.ts` (the chain), `src/routes.ts` (mounting), `modules/*/**.routes.ts` (handlers).

Middleware is an interceptor chain. If you have written Axios interceptors or Redux middleware, you
already have the model: a list of functions, each free to act, mutate, short-circuit, or hand on.
`src/app.ts` is that list, numbered, with the reason for each position.

Three things specific to Express that are worth internalising:

- **Order is behaviour, not style.** CORS must precede anything that can reject, because a browser
  preflight is an `OPTIONS` request with no `Authorization` header. Auth first would 401 the
  preflight, the real request never fires, and DevTools reports a *CORS error* for an auth bug.
- **The error handler is identified by arity.** `errorHandler(err, req, res, _next)` — four
  parameters. Drop the unused `_next` and Express silently treats it as ordinary middleware; you get
  HTML stack traces instead of your JSON envelope. `_next` is unused *on purpose*.
- **v5 forwards async rejections.** A rejected promise from an `async` handler reaches the error
  middleware by itself. That is why there is no `asyncHandler` wrapper and no `try/catch` that only
  re-throws anywhere in this codebase. In v4 you needed one; most tutorials still show it.

One Express 5 trap, solved in `validate.ts`: `req.query` is a lazy getter on the prototype with no
setter, so `req.query = parsed` throws. `Object.defineProperty` shadows it.

**Try it:** delete `_next` from `errorHandler`'s signature and hit an unknown route. The envelope
becomes an HTML page.

---

## PostgreSQL 16

**Role:** the database. Not a passive store — the place where the rules are actually true.

**Where:** `docker-compose.yml`, `src/db/migrations/0001`–`0008`.

The recurring theme of this project: **a rule that lives only in application code is a hope.** Two
concurrent requests can both pass a "does this email exist?" check; only the unique index decides
atomically. So:

| Rule | Enforced by |
| --- | --- |
| one account per email, case-insensitively | `citext` + `unique` (0002) |
| a user is in a workspace once | composite PK `(workspace_id, user_id)` (0003) |
| project keys are unique per workspace | `unique (workspace_id, key)` (0004) |
| status is one of four values | `check` constraint (0005) |
| deleting a workspace removes its projects | `on delete cascade` (ADR-008) |
| you cannot delete a user who authored work | `on delete restrict` (ADR-008) |
| task numbers do not collide | `unique (project_id, number)` + `for update` (ADR-010) |

Postgres-specific features used deliberately:

- **transactional DDL** — a migration that fails halfway leaves nothing behind, which is why
  `migrate.ts` is 80 lines and not 800. Most databases cannot do this.
- **`citext`** — case-insensitive text, so the *database* enforces "one account per email" rather
  than every code path remembering to lowercase.
- **triggers** — `set_updated_at()` in 0002. A `default now()` only fires on INSERT; without the
  trigger, `updated_at` records creation time forever and lies to every cache that trusts it.
- **`select … for update`** — row-level locking, in `insertWithNextNumber`.

**Try it:** `docs/ROADMAP.md` Milestone 1 has the `psql` drills. The one that pays off most is
`explain analyze` before and after an index — the "index drill, settled" block shows the exact plan
change.

---

## `pg`

**Role:** the Postgres driver. Raw SQL, no ORM (ADR-001).

**Where:** `src/db/pool.ts`, and every `*.repository.ts`.

**One pool per process.** Opening a connection costs a TCP handshake plus authentication plus a
backend process — tens of milliseconds — and Postgres has a hard `max_connections`. A `Client` per
request stops working the moment you have traffic.

**Every value is bound.** `$1`, `$2`, never interpolation. The one exception proves the rule:
`ORDER BY` takes an *identifier*, and an identifier cannot be a bound parameter, so
`projects.repository.ts` resolves it from a frozen map of five literal strings. That allowlist is the
only thing standing between `?sort=` and SQL injection.

Two driver behaviours that surprise people:

- `count(*)` is `bigint`, which pg returns as a **string** — a JS number cannot hold the range, so
  the driver refuses to guess. Hence `count(*)::int` in the SQL.
- Each `$n` gets **one** inferred type. `values ($1, $1, $2)` across a `citext` and a `text` column
  fails with "inconsistent types deduced for parameter $1". There is a comment about this in
  `schema.db.test.ts` because it cost me a debugging round.

`Queryable` is structural — `{ query(text, values) }` — rather than `Pool | PoolClient`. That is what
let `db/pool.ts` add slow-query timing to every query in the codebase by changing one default value,
without a single repository knowing.

**Try it:** in any repository, replace a `$1` with template interpolation. Nothing breaks — that's
the point. It is a code-review rule, not a compiler one, which is why `CLAUDE.md` §5 states it as an
automatic rejection.

---

## Zod 4

**Role:** validation at the edge, and the boundary between "untrusted input" and "typed data".

**Where:** `config/env.ts`, `middleware/validate.ts`, every `*.schemas.ts`.

Two distinct jobs:

**1. Config.** `config/env.ts` parses `process.env` at boot and **exits** on failure. A service that
starts with a missing secret doesn't fail now, it fails at 3am in a path nobody tested. `.regex()` on
the TTLs means `ACCESS_TOKEN_TTL=15min` refuses to boot instead of silently becoming `NaN` in a
cookie's `maxAge`.

**2. Requests.** Body, params **and query** — query params are user input, just less obvious.

The three habits worth copying:

- **`.strict()` on every body.** An unknown key is a 400, not a silently dropped field. This is what
  stops mass assignment: without it, `POST /auth/register` with `{"role":"admin"}` returns a cheerful
  201 and no hint the field was ignored — and the day someone spreads `req.body` into an insert, it
  stops being ignored.
- **`z.coerce` on query params**, because they arrive as strings. But **never `z.coerce.boolean()`**:
  it follows JS truthiness, so `?archived=false` — a non-empty string — becomes `true` and the filter
  means the opposite of what was asked. `projects.schemas.ts` parses the two literal strings instead.
- **`sort` is an enum, never a free string.** See the `pg` section.

Types are derived, never duplicated: `type CreateProjectInput = z.infer<typeof createProjectSchema>`.
The schema is the single definition; the type follows it.

**Try it:** shorten `JWT_SECRET` in `.env` to 10 characters and `npm run dev`. It exits 1 with a
field-level message. That is the failure this design exists to cause.

---

## Argon2

**Role:** password hashing. Argon2id, nothing else.

**Where:** `auth.service.ts`, `db/seed.ts`.

Argon2 is **deliberately slow and memory-hard**. That is the entire feature. A fast hash (MD5, SHA)
is a vulnerability, because a leaked database becomes a leaked password list at GPU speed.

Three consequences that shape the code:

1. **Rate limits.** ~100ms of CPU per call means the login and register routes are the cheapest
   denial of service in the app. `auth.routes.ts` limits them to 10 per 15 minutes.
2. **A maximum password length.** `min(12).max(200)` — the max is not politeness. Unbounded input
   into a deliberately expensive hash is free CPU burn for an attacker.
3. **The decoy hash.** `getDecoyHash()` in `auth.service.ts` is a real argon2 hash of random bytes,
   verified against when the email is unknown. Without it, "wrong password" takes 100ms and "no such
   user" takes 2ms, and that difference is measurable over a few hundred requests. Identical response
   *bodies* do not close a timing oracle.

**Try it:** `select password_hash from users limit 1` in psql. It starts `$argon2id$v=19$m=…` — the
algorithm, parameters and salt are all in there, which is why you never store a salt separately.

---

## `jsonwebtoken`

**Role:** the access token. And, just as importantly, the thing that cannot be revoked.

**Where:** `auth.service.ts` (sign), `middleware/authenticate.ts` (verify).

**A JWT is a signed claim, not a session.** The server stores nothing, which is what makes it fast —
`authenticate` does zero database queries — and is exactly why it cannot be logged out. Once issued,
it is valid until it expires. This is the single most misunderstood thing about token auth, and the
whole access/refresh design (ADR-004) follows from it:

- access token: **15 minutes**, because that is the blast radius of a stolen one
- refresh token: **not a JWT** — opaque random bytes whose hash is a database row, so it *can* be
  revoked. That row is the real session.

Two rules when verifying:

- **Always pin `algorithms: ['HS256']`.** The algorithm is a field *inside the token*, so without
  pinning, a forged token can claim `alg: none`, or claim HS256 while the server expects RS256 and
  verify its signature using the public key as an HMAC secret. Both are historical CVEs.
- **Catch `TokenExpiredError` separately.** It becomes `TOKEN_EXPIRED` rather than `UNAUTHORIZED`, so
  the client knows to refresh and retry instead of dumping the user at a login screen. `web/src/lib/
  api.ts` does exactly that, once, guarded against a loop.

**The payload is base64, not encrypted.** Anyone holding the token can read it. Only `sub` and `role`
go in.

**Try it:** log in, take the token, paste the middle segment into a base64 decoder. Your user id and
role are right there in plain text. Now imagine having put an email or a permissions list in it.

---

## Helmet

**Role:** HTTP security response headers. One line, sane defaults.

**Where:** `src/app.ts`, first in the chain.

It sets `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`,
`X-Frame-Options` and others. Mounted **first** so the headers are present even on responses produced
by later middleware — including error responses.

Separately, `app.disable('x-powered-by')` removes `X-Powered-By: Express`. Free reconnaissance for
anyone fingerprinting the stack.

These are all instructions to the *browser*. They do nothing for a curl client, which is the point:
they defend your users against attacks that happen in their browsers, not your server against
attacks on itself.

**Try it:** `curl -I localhost:4000/health`. `health.routes.test.ts` asserts two of these so a future
"let me just disable helmet to fix this CSP error" gets caught.

---

## CORS

**Role:** deciding which *other origins* may read responses made with your users' credentials.

**Where:** `src/app.ts`, position 2 — before anything that can reject.

The framing that makes CORS stop being annoying: **it is the browser protecting your users, not your
server protecting itself.** It stops `evil.com` from making an authenticated request as your logged-in
user and *reading* the response. It is not access control — a curl request ignores it entirely.

Which is why `origin: '*'` is the wrong instinct rather than a shortcut. With `credentials: true`
browsers reject the wildcard outright, and disabling CORS "to make the error go away" removes a real
protection. `env.CORS_ORIGINS` is an explicit allowlist.

`credentials: true` is required for the refresh cookie to cross origins at all.

In development the Vite proxy (`web/vite.config.ts`) forwards `/api` to `:4000`, so the browser sees
one origin and CORS never engages — which is also what lets `SameSite=Strict` work locally.

**Try it:** `curl -X OPTIONS localhost:4000/api/v1/auth/me -H 'Origin: http://evil.com' -i`. No
`Access-Control-Allow-Origin` in the response. Then try `http://localhost:5173`.

---

## Pino (+ `pino-http`)

**Role:** structured logging. JSON lines, not sentences.

**Where:** `config/logger.ts`, mounted in `app.ts` position 5.

**Structured means queryable.** `logger.info({ userId, taskId }, 'task created')` — static message,
variables in the object. You can then ask "every event for this user" without regex over prose.

`pino-http` assigns `req.id` and attaches `req.log`, so every line from one request shares an id.
It is mounted **before** the router so that errors thrown in handlers are still logged with their
request context; after the router, you would debug blind.

The part to actually read is `redact`:

```
req.headers.authorization, req.headers.cookie, res.headers["set-cookie"],
*.password, *.passwordHash, *.token, *.accessToken, *.refreshToken
```

Logs get shipped, indexed, and read by people who are not you. A logged `Authorization` header is a
live credential sitting in a search index. The same reasoning is why the slow-query log in
`db/pool.ts` records the SQL text but **never the parameters** — parameters are user data.

`pino-pretty` is development-only; production emits raw JSON for a log aggregator to parse.

**Try it:** `LOG_LEVEL=debug npm run dev`, then log in. The `authorization` header shows as
`[redacted]`.

---

## Vitest

**Role:** the test runner, and — through its `projects` feature — the enforcement of the test pyramid.

**Where:** `vitest.config.ts`, `test/setup-*.ts`, every `*.test.ts`.

Two projects, and the split is load-bearing:

| Project | Files | Mocks | Speed |
| --- | --- | --- | --- |
| `unit` | everything else | repository mocked | milliseconds |
| `integration` | `*.routes.test.ts`, `*.db.test.ts` | nothing | needs Postgres |

**The filename is the selector**, so a test cannot end up in the wrong suite by accident.

Three details worth copying into any project:

- **`sequence.shuffle`** on both projects. "Passes in any order" is a property worth enforcing, not
  hoping for. A test that passes only because an earlier one left state behind fails on someone
  else's machine.
- **The `_test` guard** in `test/test-env.ts`. The integration suite truncates tables; it refuses to
  run against a database whose name does not end in `_test`. That guard has already fired once.
- **Dynamic import in `setup-integration.ts`.** ESM evaluates all static imports before any module
  body runs, so a static `import { pool }` would read `DATABASE_URL` *before* the setup file could
  point it at `app_test`. `await import()` is what makes the ordering explicit.

**Try it:** `npx vitest run --project unit` — 30-odd tests in under a second, with no Docker running
at all.

---

## Supertest

**Role:** driving the API over real HTTP, in-process.

**Where:** every `*.routes.test.ts`.

`request(app).post('/api/v1/…')` binds an ephemeral port, makes a genuine HTTP request, and tears it
down. **This is the entire reason `app.ts` and `index.ts` are separate files**: `app` is a request
handler, `index.ts` is the only thing that opens a socket. No port to choose, no race between "server
started" and "test ran", no cleanup.

Because it is real HTTP, it tests things a function call cannot: status codes, the `Location` header,
`Set-Cookie` attributes (`auth.routes.test.ts` asserts `HttpOnly`, `SameSite=Strict` and the path),
and the exact JSON envelope.

Route tests **never mock the database** (ADR-005). The bugs worth catching here — a wrong column, a
constraint, a cascade — are precisely what a mock invents away. `test/factories.ts` creates users
through the real `POST /auth/register`, so a fixture cannot drift from the code under test.

The tests worth reading first are the `access control` blocks in `projects.routes.test.ts` and
`tasks.routes.test.ts`. Every one of them would be a genuine vulnerability if it failed.

**Try it:** delete `requireProjectAccess` from one method in `tasks.service.ts`. The suite tells you
which one, by name.

---

## Vite + React

**Role:** a client that exercises the API from a real browser. Deliberately ugly, deliberately small.

**Where:** `web/`, about 300 lines total.

Its job is narrow and worth stating: **the things curl cannot show you.** curl can prove `/auth/login`
returns a token. Only a browser can demonstrate that

- the refresh cookie is `httpOnly` — `document.cookie` in the console does not contain it
- `SameSite=Strict` behaves
- a page reload loses the in-memory access token and recovers the session from a cookie the
  JavaScript never sees
- a 400's `details` array maps onto form fields

`web/src/lib/api.ts` holds the access token in a **module variable**. Not `localStorage`, which any
injected script can read — one XSS would be a stolen session. The cost is that a reload loses it,
which is what `/auth/refresh` is for.

`web/vite.config.ts` proxies `/api` and `/health` to `:4000`, so development is same-origin.

No router, no state library, no component library, no styling beyond a monospace stylesheet. If a
frontend task here grows past ~30 lines, it is out of scope (`CLAUDE.md` §1).

---

## The shape of a request, end to end

Following `POST /api/v1/projects/:projectId/tasks` all the way down ties every tool together:

```
helmet          security headers, before anything can respond
  cors          answers the preflight before auth could 401 it
    json        body parsed, 100kb cap
      cookies   refresh cookie decoded (unused on this route)
        pino    req.id assigned; every line below shares it
          rateLimit          cheap rejection before touching the DB
            authenticate     JWT verified, HS256 pinned → req.user     [401]
              validate       Zod: params + .strict() body → typed      [400]
                service      membership read: project → workspace      [403/404]
                             assignee must be a workspace member       [400]
                             withTransaction:
                               select … for update on the project row
                               allocate number, insert                 [201]
                repository   parameterized SQL, row → entity
        errorHandler         the only place a throw becomes a response
```

Every bracket is a decision documented somewhere in `docs/`. The layering means the service in the
middle can be called from a script, a job, or a WebSocket handler without inventing a fake request —
which is what makes Phase 2 possible without a rewrite.
