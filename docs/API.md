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
| `PROJECT_KEY_TAKEN` | 409 | a project with that key already exists in the workspace |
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

> Implemented: health, auth, projects, tasks and comments. Add each new endpoint here as it is
> built — request
> schema, response, status codes, auth requirement — in the same change that adds the code.

### Auth

Nothing here is a workspace-scoped resource, so these are the only public write endpoints.

`POST /api/v1/auth/register` · `POST /api/v1/auth/login` — **201 / 200**

```json
{ "email": "ada@example.com", "name": "Ada", "password": "at least 12 characters" }
```

Both return `{ "user": { … }, "accessToken": "…" }` **and set the refresh cookie**. The refresh
token is never in the body.

**Errors:** 400 `VALIDATION_ERROR` · 401 `INVALID_CREDENTIALS` (login) · 409 `EMAIL_TAKEN`
(register) · 429 `RATE_LIMITED` (10 per 15 min, keyed on IP **and** email)

Login answers identically for a wrong password and an unknown email, and takes the same time either
way. `name` is only accepted by register; login does **not** enforce the 12-character minimum,
because a 400 there would tell an attacker which guesses were worth making.

`POST /api/v1/auth/refresh` — **200**, same body as login. Reads the cookie, rotates it.

**Errors:** 401 `UNAUTHORIZED` (missing, unknown, expired, or already-used token) — the cookie is
cleared on every failure. Presenting an already-rotated token revokes **every** session for that
user: two parties holding one token means one of them stole it.

`POST /api/v1/auth/logout` — **204**, always, even for a token that was never valid. Revokes the
stored session. The access token stays valid until it expires; that is inherent to stateless auth
and the reason its TTL is 15 minutes.

`GET /api/v1/auth/me` 🔒 — **200** the caller's `User`, read from the database rather than echoed
from the token, so a deleted account is caught.

**Errors:** 401 `UNAUTHORIZED` · 401 `TOKEN_EXPIRED` (refresh and retry) · 404 `NOT_FOUND`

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

### Projects 🔒

**Every projects route requires a token, and membership of the owning workspace.** Two failure
modes, deliberately different:

| Situation | Answer | Why |
| --- | --- | --- |
| no / bad token | 401 `UNAUTHORIZED` | who are you? |
| not a member of the workspace | **404 `NOT_FOUND`** | a 403 would confirm the id is real |
| a member, but role `viewer` on a write | 403 `FORBIDDEN` | they already know it exists |

Write operations (`POST`, `PATCH`, `DELETE`) need `owner`, `admin` or `member`. Reads accept any
role including `viewer`. The role comes from the `workspace_members` row, not from the user — which
is why the check is a service-layer database read and not middleware (ADR-006, ADR-009).

A project belongs to exactly one workspace. The **collection** is nested under its workspace,
because a project has no meaning without one; the **item** routes are flat, because a project id is
globally unique and adding a redundant workspace segment would create a mismatch nobody validates.

The `Project` resource:

```json
{
  "id": "0f0e…",
  "workspaceId": "7a1b…",
  "key": "API",
  "name": "Platform API",
  "description": "The backend everyone depends on.",
  "archivedAt": null,
  "createdAt": "2026-08-05T10:00:00.000Z",
  "updatedAt": "2026-08-05T10:00:00.000Z"
}
```

`key` is 2–10 characters, uppercase letters and digits, starting with a letter, and **unique per
workspace**. It appears in task references (`API-14`), so it is immutable after creation — there is
no way to change it via `PATCH`.

Archiving is a boolean on the way in and a timestamp on the way out: `PATCH { "archived": true }`
sets `archivedAt`, `false` clears it. Archiving something already archived keeps the original
timestamp.

#### `GET /api/v1/workspaces/:workspaceId/projects`

**Query**

| Param | Type | Default |
| --- | --- | --- |
| `page` | int ≥ 1 | 1 |
| `limit` | int 1–100 | 20 |
| `sort` | `createdAt:desc` · `createdAt:asc` · `name:asc` · `name:desc` · `key:asc` | `createdAt:desc` |
| `q` | string 1–100, matches `name` case-insensitively | — |
| `archived` | `true` / `false` — the literal strings, not truthiness | — (both) |

**200**
```json
{
  "data": [ { "id": "0f0e…", "key": "API" } ],
  "pagination": { "page": 1, "limit": 20, "total": 3, "totalPages": 1 }
}
```

**Errors:** 400 `VALIDATION_ERROR` (bad uuid, `limit` over 100, `sort` outside the allowlist) ·
404 `NOT_FOUND` (no such workspace — deliberately not an empty page, so a client can tell
"this workspace has no projects" from "this workspace does not exist")

#### `POST /api/v1/workspaces/:workspaceId/projects`

**Body** — unknown fields are rejected, not ignored.
```json
{ "key": "API", "name": "Platform API", "description": "Optional, may be null." }
```

**201** the created project, plus `Location: /api/v1/projects/<id>`

**Errors:** 400 `VALIDATION_ERROR` · 404 `NOT_FOUND` (workspace) ·
409 `PROJECT_KEY_TAKEN` (that key already exists in this workspace)

#### `GET /api/v1/projects/:id`

**200** the project · **Errors:** 400 `VALIDATION_ERROR` (not a uuid) · 404 `NOT_FOUND`

#### `PATCH /api/v1/projects/:id`

**Body** — at least one field; an empty object is a 400.
```json
{ "name": "Renamed", "description": null, "archived": true }
```

`description: null` clears it; omitting the field leaves it alone.

**200** the updated project · **Errors:** 400 `VALIDATION_ERROR` (empty body, unknown field,
including `key`) · 404 `NOT_FOUND`

#### `DELETE /api/v1/projects/:id`

**204** no body. Cascades to the project's tasks and their comments (ADR-008).

**Errors:** 400 `VALIDATION_ERROR` · 404 `NOT_FOUND`

### Tasks 🔒

Same authorization rules as projects — membership of the owning workspace, reached by
task → project → workspace → membership. Reads accept any role; writes (including **posting a
comment**) need `owner`, `admin` or `member`.

```json
{
  "id": "0f0e…",
  "projectId": "7a1b…",
  "number": 14,
  "reference": "API-14",
  "title": "Add refresh token rotation",
  "description": null,
  "status": "in_progress",
  "priority": "urgent",
  "assigneeId": "3c2d…",
  "createdBy": "9e8f…",
  "dueAt": null,
  "createdAt": "2026-08-05T10:00:00.000Z",
  "updatedAt": "2026-08-05T10:00:00.000Z",
  "commentCount": 2
}
```

`number` is allocated per project under a row lock and is **not** settable by a client (ADR-010);
`reference` is `key-number`, precomputed so no client has to know the format. `commentCount` appears
only on the list endpoint.

`status`: `todo` · `in_progress` · `blocked` · `done`. `priority`: `low` · `medium` · `high` ·
`urgent`. Both are enforced by check constraints, not only by Zod.

#### `GET /api/v1/projects/:projectId/tasks`

| Param | Type | Default |
| --- | --- | --- |
| `page` / `limit` | int, limit capped at 100 | 1 / 20 |
| `sort` | `createdAt:desc` · `createdAt:asc` · `number:asc` · `number:desc` · `dueAt:asc` | `createdAt:desc` |
| `status` | one of the four | — |
| `assigneeId` | a uuid, `me`, or `none` (unassigned) | — |
| `q` | string 1–100, matches `title` | — |

**200** `{ data, pagination }`, each task carrying `commentCount`.
`dueAt:asc` sorts nulls last — a task with no due date is not the most urgent thing in the list.

#### `POST /api/v1/projects/:projectId/tasks`

```json
{ "title": "…", "description": null, "status": "todo", "priority": "high",
  "assigneeId": "3c2d…", "dueAt": "2026-09-01T00:00:00.000Z" }
```

Only `title` is required. **201** + `Location: /api/v1/tasks/<id>`.

**Errors:** 400 `VALIDATION_ERROR` — including an `assigneeId` who is not a member of the workspace,
which is both an integrity rule and a way of refusing to confirm that a uuid exists · 403 · 404

#### `GET` / `PATCH` / `DELETE /api/v1/tasks/:id`

`PATCH` accepts `title`, `description`, `status`, `priority`, `assigneeId`, `dueAt`; at least one.
`number`, `projectId` and `createdBy` are rejected — they are facts, not preferences.
`DELETE` → **204**, cascading to the task's comments.

#### `GET` / `POST /api/v1/tasks/:id/comments`

```json
{ "body": "1–5000 characters" }
```

**200** `{ data, pagination }` oldest-first — the order a thread reads. Each comment carries
`authorName`, joined rather than fetched per row. **201** on create.

**Errors:** 400 · 403 (a `viewer` may read a thread but not post) · 404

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