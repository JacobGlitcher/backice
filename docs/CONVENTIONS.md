# Conventions

Small, boring rules. Their value is that they're the same every time.

## Files and naming

| Thing | Convention | Example |
| --- | --- | --- |
| files | kebab-case, role suffix | `users.repository.ts`, `error-handler.ts` |
| module folder | plural resource | `modules/applications/` |
| types / classes | PascalCase | `type User`, `class NotFoundError` |
| functions / vars | camelCase | `findUserByEmail` |
| constants | SCREAMING_SNAKE | `ACCESS_TOKEN_TTL` |
| DB tables / columns | snake_case, plural tables | `job_postings.created_at` |
| routes | plural, kebab, no verbs | `/api/v1/job-postings/:id` |
| env vars | SCREAMING_SNAKE | `DATABASE_URL` |
| error codes | SCREAMING_SNAKE, stable | `EMAIL_TAKEN` |

Repository functions read as data access: `findById`, `findAll`, `insert`, `update`, `deleteById`.
Service functions read as use cases: `registerUser`, `applyToPosting`, `publishPosting`. If a
service function is called `createX` and does nothing but forward to the repository, that's fine —
don't invent ceremony, but keep the layer.

## Imports and modules

- ESM only. Relative imports **must include the `.js` extension** (`./users.service.js`) even
  though the file is `.ts` — that's what TypeScript's `nodenext` resolution emits.
- Named exports everywhere. No default exports (they make renames invisible in review).
- Import order: node builtins → external → internal (`@/…` or relative). Don't hand-sort; let the
  linter do it.

## TypeScript

- `strict: true`. No `any`, no `!`, no `as` to escape a real type problem. `as const` is fine.
- Derive types from Zod, don't duplicate them: `type CreateUserInput = z.infer<typeof createUserSchema>`.
- Domain entities are hand-written types in `*.types.ts` — they represent rows, not requests.
- Never widen a repository return to `any` to make a mapping compile. Map explicitly:
  `pg` returns `snake_case` columns; convert to `camelCase` in the repository, so the rest of the
  codebase never sees database naming.
- Function return types are explicit on anything exported.

## Async

- `async`/`await` only, no raw `.then()` chains.
- Independent awaits go in `Promise.all`. Sequential awaits inside a loop over rows is almost always
  the N+1 you're about to be surprised by.
- Never `await` inside a `for` loop against the database when a single query with `= ANY($1)` works.
- Every `await` that can reject is either handled deliberately or allowed to propagate to the error
  handler. Never `catch` just to `console.error` and continue.

## Errors

Throw, don't return error objects. The error carries the status; the middleware does the formatting.

```ts
// shared/errors.ts
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
export class NotFoundError extends AppError {
  constructor(what: string) { super(404, 'NOT_FOUND', `${what} not found`); }
}
export class ConflictError extends AppError {
  constructor(code: string, message: string) { super(409, code, message); }
}
```

```ts
// service
const user = await usersRepository.findById(id);
if (!user) throw new NotFoundError('User');
```

Rules:
- `message` is safe to show a client. Anything sensitive goes to the logger, not the message.
- `code` is what a client branches on; it is part of the API contract and never changes silently.
- Unknown errors (not `AppError`) become a generic 500. Log the stack; return
  `{ error: { code: 'INTERNAL', message: 'Internal server error' } }` and nothing more.

## Validation

Validate once, at the edge. Schemas live in `<module>.schemas.ts`.

```ts
export const createUserSchema = z.object({
  email: z.email(),
  password: z.string().min(12).max(200),
  name: z.string().trim().min(1).max(100),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;
```

- `.strict()` on request bodies when unknown keys should be an error rather than silently dropped.
- Coerce query params — they are always strings: `z.coerce.number().int().min(1).default(1)`.
- Services accept the inferred type and trust it. Re-validating in the service means the boundary
  isn't doing its job.
- Validate `process.env` the same way, in `config/env.ts`, and export the parsed object. Nothing
  else in the codebase reads `process.env`.

## Logging

Pino, structured, never `console.log`.

```ts
logger.info({ userId, postingId }, 'application submitted');   // object first, message second
```

- Message strings are static; variables go in the object. That's what makes logs queryable.
- Levels: `error` = needs a human; `warn` = handled but suspicious; `info` = business events;
  `debug` = development detail.
- `redact` is configured for `req.headers.authorization`, `req.headers.cookie`, `*.password`,
  `*.token`. Extend it when a new sensitive field appears — never log a whole request body.
- Log at the boundary where you have context, not in five places on the way up.

## HTTP

- `GET` never mutates. `POST` creates → 201 with the created resource. `PATCH` for partial update →
  200. `PUT` only for full replacement. `DELETE` → 204, no body.
- No verbs in paths. `POST /postings/:id/publish` is acceptable when the action isn't CRUD-shaped.
- Version at the root: `/api/v1`.
- Success bodies are the resource, or `{ data, pagination }` for lists. See `docs/API.md`.

## Comments

Comment the *why*, never the *what*. A comment explaining a non-obvious SQL choice, a race
condition, or an ordering constraint is valuable. `// get user by id` above `getUserById` is noise.

Because this is a learning repo, one extra allowance: a short `// LEARNING:` note on a genuinely
new concept is welcome the first time it appears. Not the fifth.

## Git

- Conventional commits: `feat(users): add registration endpoint`, `fix(db): correct FK cascade`.
- One concern per commit. Migrations commit together with the code that needs them.
- Never commit `.env`, `dist/`, or `node_modules/`.