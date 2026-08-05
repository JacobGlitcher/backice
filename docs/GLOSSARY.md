# Glossary — backend terms, in frontend terms

For a developer who already knows HTTP, async, modules and types. Each entry: the analogy, then
where the analogy breaks — because the break is usually the actual lesson.

---

**Middleware** — an interceptor chain, like Axios interceptors or Redux middleware. A function
`(req, res, next)` that can inspect, mutate, short-circuit, or pass along. *Where it breaks:* order
is everything and it's implicit — defined by registration order, not by any declaration. And
anything can end the chain by responding, so a middleware that responds without returning will try
to respond twice.

**Route handler** — the component at the end of the chain. Its job is HTTP: read validated input,
call a service, choose a status code. All logic below is someone else's.

**Service layer** — a custom hook. The reusable logic, independent of how it's called. A service
should be callable from a route, a CLI script, or a cron job without change.

**Repository** — your API client module, except the remote is Postgres. All SQL lives here, nowhere
else, for the same reason all `fetch` calls live in one place on the frontend.

**ORM** — a framework that maps rows to objects, like a heavy data layer that writes the SQL for
you. *Where it breaks:* the generated query is real and sometimes bad. You need to read SQL to know
when. Hence: raw SQL first.

**Migration** — a versioned, ordered, irreversible-once-shipped change to the database schema. Think
git commits, but the working tree is production data. *Where it breaks:* there's no `git revert`.
Editing an applied migration doesn't retroactively change any database that already ran it.

**Connection pool** — a fixed set of reusable database connections, because opening one is
expensive and Postgres allows only so many. Closest frontend analogy: an HTTP keep-alive pool.
*Where it breaks:* forget to release a connection and the pool drains — the app hangs with no error,
which is the most confusing failure mode you'll meet.

**Transaction** — `begin` … `commit`, and everything inside either all happens or none of it does.
There's no frontend equivalent because you rarely have multi-step atomic writes. The mental model:
an optimistic update you can perfectly roll back, guaranteed by the database.

**ACID** — the four properties a transaction guarantees: **A**tomic (all or nothing), **C**onsistent
(constraints hold), **I**solated (concurrent transactions don't see each other's partial work),
**D**urable (committed means survives a crash).

**Race condition** — two requests interleaving on the same row. Frontend has this with stale
closures and out-of-order responses; the backend version corrupts persisted data. Classic: two
requests both read `balance = 100`, both write `90`, and one withdrawal vanishes. Fix: `SELECT …
FOR UPDATE`, a unique constraint, or an atomic `update … set balance = balance - 10`.

**Idempotency** — doing it twice has the same effect as once. `PUT` and `DELETE` should be
idempotent; `POST` isn't. Matters because clients retry — including the browser, including your
mobile app on a flaky connection.

**N+1 query** — you fetch 20 postings, then loop and fetch each one's company: 21 queries. The exact
shape of a `useEffect` firing per list item. Fix with a `JOIN` or one batched
`WHERE id = ANY($1)`. On the backend the cost compounds — 21 queries × 100 concurrent users.

**Index** — a lookup structure so the database doesn't scan every row. `Map` vs `Array.find()`.
*Where it breaks:* every index slows writes and takes disk, and the planner may ignore one you
expected it to use — which is why you read `EXPLAIN ANALYZE` instead of assuming.

**Query plan / `EXPLAIN ANALYZE`** — the database showing its work: what it will do, and (with
`ANALYZE`) what it actually did and how long each step took. `Seq Scan` on a big table in a hot path
means a missing index. This is the backend equivalent of a flame chart.

**Foreign key** — a constraint saying this column must reference an existing row over there. Like a
required prop the runtime actually enforces. `on delete cascade` deletes the children;
`on delete restrict` blocks the parent's deletion.

**Normalization** — storing each fact once and referencing it, rather than copying it into many
rows. Same instinct as a single source of truth in state management. Denormalizing (deliberate
duplication for read speed) is a later optimization with a cost: keeping the copies in sync.

**JWT** — a signed, base64-encoded JSON payload. Anyone can *read* it; only the holder of the secret
can *forge* it. *Where it breaks:* it is not a session and cannot be revoked — the server keeps no
record of it. That single fact drives the whole access/refresh design in `docs/SECURITY.md`.

**Session** — the server does keep a record, so it can be revoked instantly, at the cost of a
lookup per request. Our refresh tokens are effectively sessions; the access token is the stateless
fast path.

**Hashing vs encryption** — hashing is one-way (passwords; you never need them back). Encryption is
two-way (data you must read later). Encrypting passwords is a bug, not a stronger version.

**Salt** — random bytes mixed into each password hash so identical passwords produce different
hashes and precomputed rainbow tables are useless. Argon2 handles it; you never write salt code.

**CORS** — the browser refusing to let JS on origin A *read* a response from origin B unless B
allows it. *Where it breaks:* it is enforced by the browser, for the browser. `curl` ignores it
entirely. It protects your users from other sites, not your API from attackers — so `origin: '*'`
doesn't "fix" anything, it removes the protection.

**Preflight** — the automatic `OPTIONS` request the browser sends before a "non-simple" request
(custom headers, `PATCH`, JSON with credentials) to ask permission. It carries no `Authorization`
header — which is why CORS middleware must be registered before authentication.

**CSRF** — another site causing the browser to send a request *with your cookies attached*. Only
affects cookie-based auth, which is why the refresh cookie is `SameSite=Strict`. `Authorization`
headers aren't sent automatically, so they aren't CSRF-able.

**XSS** — attacker script running on your page. Relevant here because it can read `localStorage`
but not an `httpOnly` cookie — that's the whole storage argument.

**IDOR** — Insecure Direct Object Reference: `/postings/123` returns someone else's posting because
the code checked *authentication* and forgot *ownership*. The most common real API vulnerability,
and it's a one-line omission.

**Structured logging** — logs as JSON objects, not sentences, so they can be queried and correlated
by request id. `console.log('user created ' + id)` is unsearchable at volume;
`logger.info({ userId }, 'user created')` is.

**Health check / liveness vs readiness** — liveness: is the process alive (no dependencies touched)?
Readiness: can it serve traffic (database reachable)? Conflating them means a database blip restarts
a perfectly healthy service.

**Graceful shutdown** — on `SIGTERM`, stop accepting new connections, finish in-flight requests,
close the pool, exit. Without it, deploys drop live requests.

**Backpressure** — the system telling callers to slow down (429, queue limits) instead of accepting
work it can't do. Debouncing, one layer down and with real consequences.

**Environment variable** — configuration from outside the artifact. Like build-time env vars, but
read at runtime, so the same build runs in every environment. Validate them at boot and crash
loudly if one is missing.

**Stateless** — any instance can serve any request, because nothing important lives in process
memory. It's what lets you run three copies behind a load balancer. In-memory caches and sockets
are the things that quietly break it.