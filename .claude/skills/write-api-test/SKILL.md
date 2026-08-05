---
name: write-api-test
description: Write Vitest + Supertest tests for this backend — integration tests against a real Postgres test database, service unit tests with mocked repositories, factories, auth helpers, and the required per-endpoint case list. Use when adding tests, when an endpoint has none, or when the suite is flaky. Triggers on "write tests", "test this endpoint", "supertest", "vitest", "flaky test", "coverage".
---

# Write an API test

Read `docs/TESTING.md` for the strategy. This is the how.

## Which kind

**Integration (default)** — Supertest against the real app and the real `app_test` database. Every
endpoint gets these. The bugs that matter live in the wiring: column names, constraints, cascades,
transaction boundaries. A mocked route test passes while the app is broken.

**Unit** — a service with real branching logic, repository mocked. Skip it for services that only
forward to a repository; the route test already covers those.

Never mock the database in a route test.

## Required cases per endpoint

1. Happy path — status and body shape
2. Validation failure — 400, `VALIDATION_ERROR`, the offending field in `details`
3. Unauthenticated — 401 when a token is required
4. Wrong user / wrong role — 403, **or 404 where existence must not leak**
5. Not found — 404 for an id that doesn't exist
6. The interesting conflict — duplicate, already-applied, illegal state transition
7. Negative assertions — no `passwordHash`, no token, no stack trace in the body

Missing any of 3–6 for a protected endpoint means the endpoint isn't done.

## Integration test shape

```ts
import request from 'supertest';
import { app } from '../../app.js';
import { createUser, createCompany } from '../../../test/factories.js';
import { authHeaderFor } from '../../../test/auth.js';

describe('POST /api/v1/postings', () => {
  it('creates a posting for the callers own company', async () => {
    const user = await createUser({ role: 'employer' });
    await createCompany({ ownerId: user.id });

    const res = await request(app)
      .post('/api/v1/postings')
      .set(authHeaderFor(user))
      .send({ title: 'Backend Engineer', description: '…' })
      .expect(201);

    expect(res.body).toMatchObject({ title: 'Backend Engineer', status: 'draft' });
    expect(res.headers.location).toBe(`/api/v1/postings/${res.body.id}`);
  });

  it('rejects an unknown field', async () => {
    const user = await createUser({ role: 'employer' });
    const res = await request(app)
      .post('/api/v1/postings')
      .set(authHeaderFor(user))
      .send({ title: 'x', description: 'y', status: 'published' })   // status is not client-settable
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('requires authentication', async () => {
    await request(app).post('/api/v1/postings').send({ title: 'x' }).expect(401);
  });

  it('forbids a job seeker', async () => {
    const user = await createUser({ role: 'seeker' });
    await request(app).post('/api/v1/postings').set(authHeaderFor(user)).send(valid).expect(403);
  });
});
```

`app` is imported without `listen()` — Supertest binds its own ephemeral port. That's the reason
`app.ts` and `index.ts` are separate.

## Test infrastructure

**`test/setup-integration.ts`**

```ts
// Guard first — this has saved someone's dev database on every project that had it.
if (!env.DATABASE_URL.endsWith('_test')) {
  throw new Error(`Refusing to run tests against ${env.DATABASE_URL}`);
}

beforeAll(async () => { await runMigrations(); });
beforeEach(async () => {
  await pool.query('truncate table applications, postings, companies, users restart identity cascade');
});
afterAll(async () => { await pool.end(); });   // or Vitest hangs on the open handle
```

Truncate, don't drop-and-recreate — much faster, and `restart identity` resets sequences.

**`test/factories.ts`** — every factory takes overrides and fills sane defaults, so a test states
only what it cares about:

```ts
export async function createUser(overrides: Partial<NewUser> = {}) {
  return usersRepository.insert({
    email: `user-${randomUUID()}@example.com`,
    passwordHash: await argon2.hash('password-for-tests'),
    role: 'seeker',
    ...overrides,
  });
}
```

Unique emails per call — reused constants cause conflicts once tests run in a different order.

**`test/auth.ts`** — `authHeaderFor(user)` signs a real access token with the real secret. Don't
mock the auth middleware; if the token flow breaks, every test should notice.

## Unit test shape

```ts
vi.mock('./postings.repository.js');

it('rejects a user with no company', async () => {
  vi.mocked(companiesRepository.findByOwnerId).mockResolvedValue(null);
  await expect(createPosting(actor, input)).rejects.toBeInstanceOf(ForbiddenError);
});
```

Assert the outcome (the thrown error, the returned value), not the mechanics ("the repository was
called once"). Call-count assertions lock the test to today's implementation and break on every
harmless refactor.

## Flakiness

Almost always one of three things:

- **Shared state** — a `beforeAll` that seeds data which some test mutates. Move it to `beforeEach`.
- **Parallelism** — multiple workers truncating the same database. Run integration tests in a single
  fork, or give each worker its own database.
- **Order dependence** — a test that relies on a row created by an earlier test. Run with
  `--sequence.shuffle` occasionally to flush these out.

A flaky test is a bug in the test, and it costs more than the coverage is worth. Fix it or delete it;
never `.skip` it to get a green run.

## Done

- [ ] All required cases present
- [ ] Real database for route tests, no HTTP-layer mocks
- [ ] Factories with overrides, unique data per call
- [ ] Negative assertions on sensitive fields
- [ ] `npm test` passes twice in a row from a clean database
- [ ] No `.skip`, no failing tests left behind