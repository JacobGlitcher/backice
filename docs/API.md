# API contract

Living document. **Any change to an endpoint updates this file in the same commit.** If code and
this file disagree, that's a bug in the change, not in the doc.

Base URL: `/api/v1`

---

## Response shapes

Every response the API produces is one of exactly three shapes.

**Single resource** — the resource itself, no envelope:

```json
{ "id": "0f0e…", "email": "a@b.com", "name": "Ada", "createdAt": "2026-08-05T10:00:00.000Z" }
```

**Collection** — data plus pagination:

```json
{
  "data": [ { "id": "0f0e…" } ],
  "pagination": { "page": 1, "limit": 20, "total": 137, "totalPages": 7 }
}
```

**Error** — always this, for every 4xx and 5xx, from the central error handler:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request body",
    "details": [ { "path": "email", "message": "Invalid email address" } ]
  }
}
```

`details` is optional and only present for validation errors. Clients branch on `code`, show
`message`, and map `details` onto form fields. `code` is a stable part of the contract.

## Conventions

- All timestamps are ISO 8601 UTC strings. All ids are UUIDs.
- Field names are `camelCase` in JSON, even though the database uses `snake_case`. The repository
  layer does the conversion.
- `password_hash` and any token is never serialized. Repositories that read them return a type that
  the response mapper cannot accidentally pass through.
- Unknown fields in a request body are rejected (400), not ignored.

## Status codes

| Code | Used for |
| --- | --- |
| 200 | successful GET / PATCH / PUT |
| 201 | POST created a resource — include `Location` header |
| 204 | successful DELETE, empty body |
| 400 | malformed or invalid input (`VALIDATION_ERROR`) |
| 401 | missing / expired / invalid credentials — the client should authenticate |
| 403 | authenticated, but not allowed — authenticating again won't help |
| 404 | resource doesn't exist, *or* exists but the caller may not know that |
| 409 | conflict with current state — duplicate email, already applied |
| 422 | syntactically valid but semantically impossible (use sparingly; prefer 400) |
| 429 | rate limited — include `Retry-After` |
| 500 | unhandled — never leaks internals |

401 vs 403 is the one people get wrong: 401 means "who are you?", 403 means "I know who you are, no."

## Error codes

| Code | Status | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | body/query/params failed schema validation |
| `UNAUTHORIZED` | 401 | no or invalid access token |
| `INVALID_CREDENTIALS` | 401 | login failed — deliberately does not say which part |
| `TOKEN_EXPIRED` | 401 | access token expired; client should refresh |
| `FORBIDDEN` | 403 | authenticated but not permitted |
| `NOT_FOUND` | 404 | resource does not exist |
| `EMAIL_TAKEN` | 409 | registration with an existing email |
| `RATE_LIMITED` | 429 | too many requests |
| `INTERNAL` | 500 | unexpected server error |

## Pagination, filtering, sorting

List endpoints accept:

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `page` | int ≥ 1 | 1 | offset pagination |
| `limit` | int 1–100 | 20 | hard cap enforced by schema |
| `sort` | string | resource-specific | `field:asc` / `field:desc`, **validated against an allowlist** |
| `q` | string | — | free-text search where supported |

The `sort` allowlist is not optional. Interpolating a user-supplied column name into `ORDER BY` is
SQL injection — and it's the one place a parameterized query can't save you, because identifiers
can't be parameters. Map the input to a known column name or reject it.

Total count comes from a second `COUNT(*)` query with the same `WHERE`, run in the same request.
(Fine at this scale. When it stops being fine, that's a Milestone 5 conversation about keyset
pagination.)

## Authentication

- Access token: JWT, ~15 min, sent as `Authorization: Bearer <token>`. The client keeps it in
  memory only.
- Refresh token: opaque random string in an `httpOnly`, `secure`, `sameSite=strict` cookie. Its
  **hash** is stored server-side so it can be revoked.
- `POST /auth/refresh` rotates: the old refresh token is invalidated as the new one is issued.
- Protected endpoints are marked 🔒 below; role requirements are noted inline.

---

## Endpoints

> Only the health endpoints exist so far. Add each new endpoint here as it is built — request
> schema, response, status codes, auth requirement — in the same change that adds the code.

### Template for new entries

````md
### `POST /api/v1/postings` 🔒 employer

Creates a job posting owned by the authenticated user's company.

**Body**
```json
{ "title": "Backend Engineer", "description": "…", "salaryMin": 90000 }
```

**201**
```json
{ "id": "…", "title": "Backend Engineer", "status": "draft", "createdAt": "…" }
```

**Errors:** 400 `VALIDATION_ERROR` · 401 `UNAUTHORIZED` · 403 `FORBIDDEN` (not an employer)

**Notes:** `status` always starts as `draft`; publishing is a separate endpoint.
````

### Health

Mounted at the root, **outside `/api/v1`** — health is infrastructure, not part of the versioned
API contract, and should not move when the API version does.

#### `GET /health`

Liveness. Touches no dependencies.

**200**
```json
{ "status": "ok", "uptime": 42 }
```

`uptime` is whole seconds since the process started.

#### `GET /health/db`

Readiness. Runs `select 1` through the pool.

**200**
```json
{ "status": "ok", "database": "up", "latencyMs": 17 }
```

**503** `SERVICE_UNAVAILABLE` when the pool cannot answer. The underlying driver error is logged
with the request id, never returned — a connection error can leak host names and credentials.

Keep the two separate: a liveness check that queries the database will restart a perfectly healthy
service during a database blip, turning a small outage into a large one.