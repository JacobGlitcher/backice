# Security

Not a compliance checklist — the small set of things that are genuinely easy to get wrong and
expensive to get wrong.

## Passwords

Argon2id, via the `argon2` package. Nothing else.

```ts
const hash = await argon2.hash(password);          // argon2id is the default; salt is generated
const ok   = await argon2.verify(hash, password);  // never compare hashes yourself
```

- Never MD5, SHA-256, or a hand-rolled salt+hash. Fast hashes are the vulnerability; Argon2 is
  deliberately slow and memory-hard so that a leaked database isn't a leaked password list.
- Never log, return, or serialize `password_hash`. It never appears in an API response.
- Minimum length 12, maximum ~200 (unbounded input into a deliberately expensive hash is a DoS).
  Length beats character-class rules; don't add "must contain a symbol".
- Hashing costs ~100ms of CPU on purpose. Rate limit the endpoints that do it.

## JWT — and what it can't do

An access token is a signed claim, not a session. The server doesn't store it, which is exactly why
it's fast — and exactly why it **cannot be revoked**. Once issued, it's valid until it expires. This
is the single most misunderstood thing about JWTs.

The consequences, and the design that follows:

- **Access token**: short-lived (~15 min), sent as `Authorization: Bearer …`. Because it can't be
  revoked, its damage window is bounded by making it short.
- **Refresh token**: long-lived (~7–30 days), opaque random bytes — *not* a JWT. Delivered in an
  `httpOnly; Secure; SameSite=Strict` cookie. Its **hash** is stored in the database, so it can be
  revoked, listed, and rotated. This is the actual session.
- **Rotation**: `POST /auth/refresh` issues a new refresh token and invalidates the old one. If an
  already-used token is presented again, that's a signal of theft — revoke the whole family.
- **Logout** deletes the stored refresh token. The access token stays technically valid until it
  expires; that's the accepted tradeoff, and it's why 15 minutes and not 15 hours.

Signing:
- `HS256` with a secret of at least 32 random bytes, from validated env. Never a literal, never
  committed, different per environment.
- Always specify the algorithm on verify — `jwt.verify(token, secret, { algorithms: ['HS256'] })`.
  Omitting it has historically allowed `alg: none` attacks.
- Set `expiresIn`, and put only `sub` (user id) and `role` in the payload. **A JWT payload is
  base64, not encrypted** — anyone holding the token can read it. Nothing private goes in there.

## Token storage in the browser

- Access token: **in memory** (a module variable / React state). Lost on refresh — that's what the
  refresh endpoint is for.
- `localStorage` is readable by any script on the page, so one XSS is a total account compromise.
  `httpOnly` cookies aren't reachable from JS at all.
- Refresh token: `httpOnly` cookie only. The frontend never sees it.
- Cookies need `SameSite=Strict` (or `Lax`) as CSRF defence, plus `Secure` outside local dev.

## Authentication vs authorization

`authenticate` answers *who* — verify the token, load the user, set `req.user`, else 401.
`authorize(...roles)` answers *may they* — check the role, else 403.

Ownership ("is this posting yours?") usually needs a database read, so it lives in the **service**,
not in middleware. And it must be checked on every single route that touches the resource — a
`GET /postings/:id/applications` that forgets it is an IDOR, the most common real-world API
vulnerability. Guessing an id must never be enough.

When hiding existence matters, return **404, not 403**: a 403 confirms the resource exists.

## Input

- Validate everything at the edge with Zod — body, params, **and query**. Query params are
  user-controlled input; they're just less obvious.
- Cap sizes: `express.json({ limit: '100kb' })`, `limit` maxima on list endpoints, max lengths on
  every string.
- SQL: parameterized queries only (`docs/DATABASE.md`). For `ORDER BY`, map to an allowlist —
  identifiers can't be parameters.
- Never pass user input to `exec`, `eval`, a file path, or a URL you then fetch (SSRF).
- Mass assignment: use `.strict()` on body schemas and build the insert from named fields. Spreading
  `req.body` into an update is how someone sets `role: 'admin'`.

## Headers and CORS

```ts
app.use(helmet());                              // sane defaults; keep them
app.use(cors({
  origin: env.CORS_ORIGINS.split(','),          // explicit allowlist, never true or '*'
  credentials: true,                            // required for the refresh cookie
}));
```

`origin: '*'` with `credentials: true` is rejected by browsers anyway — and the wildcard is the
wrong instinct: CORS is the browser protecting *your users*, not your server. It stops other origins
from reading responses made with your users' cookies. It is not a server-side access control, and
disabling it "to make the error go away" removes a real protection.

CORS middleware goes **before** authentication, or the preflight `OPTIONS` — which carries no
`Authorization` header — gets a 401 and the real request never fires.

## Rate limiting

At minimum on `POST /auth/login`, `/auth/register`, and `/auth/refresh`. Key on IP *and* on the
submitted email, so one attacker can't spread attempts across IPs and one victim's account can't be
locked out by an attacker hammering it from many. Return 429 with `Retry-After`.

## Errors and logging

- Production error responses never contain a stack trace, a SQL string, or an internal path. The
  central error handler returns `{ error: { code: 'INTERNAL', message: 'Internal server error' } }`
  for anything that isn't an `AppError`; the detail goes to the logger.
- Pino `redact` covers `req.headers.authorization`, `req.headers.cookie`, `*.password`, `*.token`.
  Never log a whole request body on an auth route.
- Login failures return one generic `INVALID_CREDENTIALS` whether the email exists or not — and
  should take roughly the same time either way. "No account with that email" is an account
  enumeration oracle.

## Secrets

- `config/env.ts` validates every variable with Zod at boot and exits on failure. Nothing else reads
  `process.env`.
- `.env` is gitignored; `.env.example` is committed with placeholder values and stays in sync.
- If a secret is ever committed, rotate it. Removing it from the working tree doesn't remove it from
  history.

## Checklist before an endpoint is done

- [ ] Input validated (body, params, query) with a `.strict()` schema
- [ ] Authentication required where it should be
- [ ] Authorization *and* ownership checked — could another user's id reach this row?
- [ ] Every query parameterized; any `ORDER BY` comes from an allowlist
- [ ] Response contains no hashes, tokens, or internal fields
- [ ] Errors leak nothing; sensitive fields redacted in logs
- [ ] Rate limited if it's expensive or authentication-related