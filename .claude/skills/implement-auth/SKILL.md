---
name: implement-auth
description: Implement or extend authentication and authorization in this project — Argon2 password hashing, register/login, access and refresh tokens with rotation, the authenticate and authorize middleware, ownership checks, and logout. Use for anything touching passwords, tokens, sessions, guards, or permissions. Triggers on "login", "register", "JWT", "auth middleware", "protect this route", "roles", "permissions", "logout", "refresh token".
---

# Implement auth

Read `docs/SECURITY.md` first — it holds the reasoning. This is the implementation order. Build it
in this sequence; each step depends on the one before.

## 1. Password hashing

```ts
const hash = await argon2.hash(password);          // argon2id default, salt generated for you
const ok   = await argon2.verify(hash, password);
```

Nothing else. No bcrypt, no SHA, no manual salt. Zod: `min(12).max(200)` — the max matters, because
unbounded input into a deliberately expensive hash is a DoS.

`password_hash` is `not null` in the database and never appears in any response type. Give the
repository two return types if needed: one *with* the hash for the login path, one without for
everything else. That's the cheapest way to make leaking it a type error.

## 2. Register

`POST /auth/register` → 201.

- Hash, insert, return the user **without** the hash.
- Duplicate email → 409 `EMAIL_TAKEN`. Rely on the unique constraint and translate Postgres error
  code `23505`; a check-then-insert loses to two concurrent requests.
- Never auto-login with a long-lived token here — issue the normal pair.

## 3. Login

`POST /auth/login` → 200, plus the refresh cookie.

- Look up by email; verify with `argon2.verify`.
- **One error for both failures**: 401 `INVALID_CREDENTIALS`, whether the email is unknown or the
  password is wrong. Saying "no such account" is an account enumeration oracle.
- Run the verify even when the user doesn't exist (against a dummy hash) so the response time
  doesn't leak existence either.
- Rate limit this route. Key on IP *and* submitted email.

## 4. Tokens

**Access token** — JWT, ~15 min:

```ts
jwt.sign({ sub: user.id, role: user.role }, env.JWT_SECRET, {
  expiresIn: env.ACCESS_TOKEN_TTL,
  algorithm: 'HS256',
});
```

Payload is base64, not encrypted — `sub` and `role` only, nothing private.

**Refresh token** — *not* a JWT. Opaque random bytes:

```ts
const token = randomBytes(32).toString('base64url');
const tokenHash = createHash('sha256').update(token).digest('hex');   // store the hash, not the token
```

Store `{ user_id, token_hash, expires_at, revoked_at }`. Send the raw token in the cookie:

```ts
res.cookie('refresh_token', token, {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api/v1/auth',            // only sent to auth routes
  maxAge: REFRESH_TTL_MS,
});
```

Why a hash in the database: a leaked database then contains no usable sessions — the same reasoning
as password hashing. SHA-256 is right here (unlike passwords) because the token is already 256 bits
of entropy; there's nothing to brute-force.

## 5. Refresh with rotation

`POST /auth/refresh` — read the cookie, hash it, look it up:

- Not found, expired, or revoked → 401, and clear the cookie.
- Valid → issue a new access token **and a new refresh token**, revoke the old row, set the new
  cookie. One row per session, rotated on every use.
- If a token that is already revoked is presented, treat it as theft: revoke every refresh token for
  that user and force a re-login. (Reuse detection — worth implementing; it's a good demonstration
  of why rotation is more than hygiene.)
- Do the revoke-and-issue in a transaction.

## 6. Middleware

**`authenticate`** — 401 on missing/invalid/expired:

```ts
const [scheme, token] = (req.headers.authorization ?? '').split(' ');
if (scheme !== 'Bearer' || !token) throw new UnauthorizedError();
const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });  // pin the algorithm
req.user = { id: payload.sub, role: payload.role };
```

Always pass `algorithms` — omitting it has historically enabled `alg: none` attacks. Catch
`TokenExpiredError` separately and return `TOKEN_EXPIRED`, so the client knows to refresh rather
than to log the user out.

Type `req.user` via module augmentation in `shared/types.ts` — never `(req as any).user`.

**`authorize(...roles)`** — assumes `authenticate` ran; 403 if the role doesn't match.

**Ownership** is *not* middleware when it needs a database read. It belongs in the service, and it
must be checked on **every** route touching the resource — read, update, delete, and every nested
route. Forgetting one is an IDOR, the most common real API vulnerability. When existence itself is
sensitive, return 404 rather than 403.

## 7. Logout

`POST /auth/logout` — revoke the stored refresh token and clear the cookie. The access token stays
valid until it expires; that's the accepted cost of stateless auth and the reason its TTL is short.
Say so explicitly rather than pretending logout is instant.

## 8. Frontend

Access token in memory only — never `localStorage`, which any injected script can read. The refresh
cookie is `httpOnly`, so the frontend never sees it. On boot and on a `TOKEN_EXPIRED` response, call
`/auth/refresh` once, then retry the original request. Guard against a refresh loop: one attempt,
then log out.

## 9. Tests

- Register: success, duplicate 409, weak password 400
- Login: success, wrong password 401, unknown email 401 **with an identical body**
- Protected route: no token 401, expired token 401 `TOKEN_EXPIRED`, wrong role 403
- Ownership: user A cannot read/update/delete user B's resource
- Refresh: rotates, old token rejected afterwards, revoked token rejected
- Logout: refresh token no longer works
- No response anywhere contains `passwordHash` or a refresh token

## Checklist

- [ ] Argon2id only; hash never serialized or logged
- [ ] Identical response for unknown email and wrong password
- [ ] Access token short, `HS256` pinned on verify, payload minimal
- [ ] Refresh token opaque, hashed in the DB, httpOnly + secure + sameSite cookie
- [ ] Rotation on refresh, with reuse detection
- [ ] Logout revokes server-side
- [ ] Rate limits on login / register / refresh
- [ ] `req.user` properly typed
- [ ] Ownership checked on every route, not just the obvious one
- [ ] Secrets from validated env, ≥32 bytes, never committed