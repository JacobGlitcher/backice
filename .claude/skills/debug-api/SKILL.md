---
name: debug-api
description: Systematic debugging for this Express + Postgres backend — isolating which layer failed, reading Pino logs, checking database state directly with psql, and a lookup table of the specific failure modes this stack produces (CORS errors that are auth bugs, hanging requests from leaked pool connections, silent middleware ordering faults). Use when an endpoint 500s, returns the wrong data, hangs, or behaves differently from the test suite. Triggers on "why is this failing", "500 error", "it hangs", "CORS error", "works in curl but not the browser", "test passes but the app doesn't".
---

# Debug an API problem

Don't guess and patch. Find the layer, then look at that layer.

## 1. Bisect the stack

Establish where it breaks before reading any code:

```bash
curl -i localhost:4000/health                      # is the process alive?
curl -i localhost:4000/health/db                   # is the database reachable?
curl -i -X POST localhost:4000/api/v1/… -H 'content-type: application/json' -d '{…}'
```

| Symptom | Layer |
| --- | --- |
| Connection refused | server not running / wrong port |
| 404 on a route you wrote | not mounted in `routes.ts`, or the path/method differs |
| 400 you didn't expect | Zod — read `error.details`, it names the field |
| 401/403 | auth middleware — decode the token at jwt.io, check `exp` and `role` |
| 500 | look at the log; the stack is there, it is not in the response by design |
| Works in curl, fails in the browser | CORS, cookies, or the Vite proxy — never the handler |
| Hangs, no response, no error | leaked pool connection, or middleware that never called `next()` |
| Test passes, app fails | the test mocked what's broken, or is using different data |

## 2. Read the logs properly

```bash
npm run dev | npx pino-pretty          # if not already configured for development
```

Every request has an id from `pino-http`. Grep it to get the whole request in one view:

```bash
npm run dev > dev.log 2>&1
grep '"req.id":"abc-123"' dev.log
```

If the failing path has no useful logging, add a temporary `logger.debug({ … }, 'checkpoint')` at
each layer boundary — route entry, service entry, before the query — and narrow down. Remove them
afterwards, or promote the genuinely useful ones to permanent `info` logs.

Never `console.log` a request body or a token to debug an auth issue. Log the shape, not the values.

## 3. Check the database directly

```bash
psql "$DATABASE_URL"
\dt                                  # tables
\d postings                          # columns, indexes, FKs — often ends the investigation
select * from postings order by created_at desc limit 5;
npm run migrate:status               # is a migration actually applied?
```

Half of "the API returns nothing" is that the row isn't there, or is there with a different
`user_id` than the query filters on. Look before theorising.

To see the query the code runs, log it: `logger.debug({ sql, params }, 'query')` in the repository,
then paste it into `psql` with the real values and run it by hand.

## 4. This stack's specific traps

**CORS error in the browser console** — usually not a CORS bug. The preflight `OPTIONS` carries no
`Authorization` header, so if `cors()` is registered *after* `authenticate`, the preflight gets a 401
and the browser reports it as CORS. Check middleware order in `app.ts` first. Also: any 500 on a
route reads as a CORS error if the error response doesn't carry the CORS headers.

**Request hangs forever** — a pool connection was checked out and never released. The `finally {
client.release() }` is missing on a path that throws. Check `select count(*) from pg_stat_activity
where datname = 'app';` — if it equals your pool `max`, that's it.

**Error handler never runs** — it must have exactly four parameters `(err, req, res, next)`. Drop
`next` and Express treats it as ordinary middleware and the error falls through to the default
handler. Also confirm it's registered *last*, after the router.

**`next()` never called** — a middleware that neither responds nor calls `next()` hangs the request
with no error at all.

**"Cannot set headers after they are sent"** — something responded twice: a middleware that
responded without `return`, or a handler that responds and then throws into the error handler.

**Cookie not sent** — needs `credentials: 'include'` on the client *and* `credentials: true` in the
CORS config *and* a matching `path` on the cookie. All three, or nothing.

**Zod rejects a query param** — query values are always strings. `z.number()` fails; `z.coerce.number()`
is what you want.

**`count(*)` returns `"42"`** — Postgres `bigint` arrives as a string. Cast: `count(*)::int`.

**Transaction didn't roll back** — a repository call inside `withTransaction` used the pool instead
of the passed `client`, so it ran on a different connection entirely.

**`ERR_MODULE_NOT_FOUND` on a relative import** — ESM needs the `.js` extension, even importing a
`.ts` file.

**Types pass, runtime disagrees** — `pool.query<Row>()` is an unchecked assertion. If the `select`
list and the row type drifted apart, TypeScript won't notice. Compare them.

## 5. Fix, then prove it

- Write a failing test that reproduces the bug **before** fixing it. If you can't reproduce it in a
  test, you don't understand it yet.
- Fix the cause, not the symptom. A `try/catch` that swallows the error is not a fix.
- Keep the test.
- If the bug came from a missing rule anywhere in `docs/`, add the rule — that's how the docs stay
  worth reading.

## 6. Explain it

Per the teaching contract: say what the actual cause was, why the symptom pointed somewhere else,
and what would have caught it earlier. The misleading symptoms above are exactly the ones worth
internalising — they're what make backend debugging feel opaque before you've met them once.