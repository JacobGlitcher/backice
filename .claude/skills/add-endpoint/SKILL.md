---
name: add-endpoint
description: End-to-end checklist for adding or changing an HTTP endpoint in this Express + pg backend — Zod schema, route, service, repository, error cases, Supertest coverage, and the API.md update. Use for any new route, any change to an existing route's input/output, and any new resource module. Triggers on "add an endpoint", "create a route", "POST /x", "expose an API for", "add CRUD for".
---

# Add an endpoint

The layer order is not negotiable: `route → service → repository`. Read `docs/ARCHITECTURE.md` if
you haven't this session.

## Before writing code

Answer these out loud in one short block. Most endpoint bugs are decided here, not in the code.

1. **Method and path** — plural, kebab-case, no verbs. `POST /postings/:id/publish` is fine for a
   non-CRUD action.
2. **Auth** — public, authenticated, or role-restricted? Is there an *ownership* rule beyond the
   role? (If yes, it lives in the service, not middleware.)
3. **Input** — body, params, query. Types, limits, what's optional, what's rejected.
4. **Output** — exact response shape and status. Which fields must *never* be serialized.
5. **Failure modes** — which of 400 / 401 / 403 / 404 / 409 apply, and the `code` for each.
6. **Data access** — one query or several? Does it write more than one table (→ transaction)? Does
   it return a list (→ pagination + index)?

If the resource is new, create `server/src/modules/<resource>/` with the five files from
`docs/ARCHITECTURE.md`.

## 1. Schema — `<resource>.schemas.ts`

```ts
export const createPostingSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10_000),
  salaryMin: z.number().int().positive().optional(),
}).strict();
export type CreatePostingInput = z.infer<typeof createPostingSchema>;

export const listPostingsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['createdAt:desc', 'createdAt:asc', 'title:asc']).default('createdAt:desc'),
  q: z.string().trim().min(1).max(100).optional(),
});
```

- `.strict()` on bodies — unknown keys are a 400, not silently dropped. This is what stops mass
  assignment.
- `z.coerce` on every query param; they arrive as strings.
- `sort` is an enum, never a free string. An allowlist is the only defence for `ORDER BY`.
- Never accept `id`, `role`, `createdAt`, or ownership columns from the client.

## 2. Repository — `<resource>.repository.ts`

Only SQL here. Parameterized, always. Take an optional `client: Pool | PoolClient = pool` so the
function can join a transaction.

```ts
export async function insert(input: CreatePostingInput & { companyId: string }, client: Queryable = pool): Promise<Posting> {
  const { rows } = await client.query<PostingRow>(
    `insert into postings (company_id, title, description, salary_min)
     values ($1, $2, $3, $4)
     returning id, company_id, title, description, salary_min, status, created_at`,
    [input.companyId, input.title, input.description, input.salaryMin ?? null],
  );
  return toPosting(rows[0]!);
}
```

- `returning` instead of a second `select`.
- Map `snake_case` rows to `camelCase` entities here, in one `toPosting` function. Nothing above
  this layer sees database naming.
- Never select `password_hash` or token columns into a type that could reach a response.
- List queries: one query for the page, one `count(*)` with the same `where`.

## 3. Service — `<resource>.service.ts`

Business rules. No `req`, no `res`, no status codes — throw typed errors.

```ts
export async function createPosting(actor: AuthUser, input: CreatePostingInput): Promise<Posting> {
  const company = await companiesRepository.findByOwnerId(actor.id);
  if (!company) throw new ForbiddenError('You must own a company to post');
  return postingsRepository.insert({ ...input, companyId: company.id });
}
```

- Ownership checks go here when they need a database read.
- Existence check → `NotFoundError`. Duplicate → `ConflictError` with a specific code. Rely on the
  unique constraint as the real guard and translate the Postgres `23505` error, rather than
  trusting a check-then-insert — two concurrent requests can both pass the check.
- Multi-table writes go in `withTransaction`, passing the client down to every repository call.

## 4. Route — `<resource>.routes.ts`

Thin. Validate, call the service, choose the status.

```ts
router.post(
  '/',
  authenticate,
  authorize('employer'),
  validate({ body: createPostingSchema }),
  async (req, res) => {
    const posting = await postingsService.createPosting(req.user, req.body);
    res.status(201).location(`/api/v1/postings/${posting.id}`).json(posting);
  },
);
```

- Middleware order: `authenticate` → `authorize` → `validate` → handler.
- No `try/catch`. Express 5 forwards async rejections to the error handler.
- No `res.status(500)` anywhere. Errors are the error handler's job.
- Mount the router in `src/routes.ts` under `/api/v1`.

## 5. Tests — required, not optional

Use the `write-api-test` skill. Minimum for every endpoint: happy path, validation 400, auth 401,
permission 403, not-found 404, and the interesting conflict. Assert the absence of sensitive fields.

## 6. Docs

Update `docs/API.md` in the **same change**: path, auth, request, response, every error code. Use
the template already in that file.

## Definition of done

- [ ] Zod schema, `.strict()`, coerced query, sort allowlist
- [ ] Repository: parameterized, `returning`, row→entity mapping, transaction-capable
- [ ] Service: rules and ownership, typed errors, no HTTP awareness
- [ ] Route: thin, correct middleware order, correct status, `Location` on 201
- [ ] Mounted in `routes.ts`
- [ ] Supertest coverage for all listed cases; `npm test` green
- [ ] `npm run typecheck` clean, no `any`
- [ ] `docs/API.md` updated
- [ ] "What to notice" note for the owner if anything here was a new concept

## Common mistakes to check for

- List endpoint with no `limit` cap → someone requests 1,000,000 rows.
- Ownership checked on the read route but forgotten on update/delete (IDOR).
- 403 where 404 is correct, leaking that a resource exists.
- `req.body` spread straight into an insert.
- Missing index on a column the new `where` filters by.
- A loop of awaited queries where one batched query would do.