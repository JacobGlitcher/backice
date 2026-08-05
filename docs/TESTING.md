# Testing

Vitest as the runner, Supertest for HTTP. Two kinds of test, and the distinction is load-bearing.

## The two suites

| | Unit | Integration |
| --- | --- | --- |
| **Tests** | services, pure helpers | routes end-to-end |
| **Database** | mocked repository | **real Postgres** (`app_test`) |
| **Entry point** | the function | Supertest against the Express app |
| **Speed** | milliseconds | tens of milliseconds |
| **Answers** | "is the business rule right?" | "does the wiring work?" |

Route tests do **not** mock the database. The most common backend bugs are in the parts a mock
replaces — a wrong column name, a missing `NOT NULL`, a foreign key that fires, a transaction that
doesn't roll back. A suite of mocked route tests passes while the app is broken.

This is the opposite of the frontend instinct to mock the network. Here the database is not a remote
service you're isolating from; it's part of the unit under test.

## Layout

```
server/
├── vitest.config.ts               projects: unit, integration
├── src/db/
│   └── schema.db.test.ts          integration — constraints and on-delete rules
├── src/modules/users/
│   ├── users.service.test.ts      unit — repository mocked
│   └── users.routes.test.ts       integration — real DB via Supertest
└── test/
    ├── setup-integration.ts       migrate once, truncate per test, close pool
    ├── factories.ts               createUser(), createPosting()
    └── auth.ts                    authHeaderFor(user)
```

**The filename is the selector.** `vitest.config.ts` routes `*.routes.test.ts` (HTTP through
Supertest) and `*.db.test.ts` (SQL and schema) to the integration project; everything else is a
unit test. Nothing is tagged by hand, so a test cannot end up in the wrong suite by accident.

`*.db.test.ts` exists because `on delete cascade`, `check` constraints and unique indexes are
*decisions*, and an unasserted decision quietly stops being true — a later migration flips
`restrict` to `cascade` and you discover it when real rows disappear. Those tests assert on
Postgres SQLSTATE codes (`23505` unique, `23503` foreign key, `23514` check) rather than on message
text, which is not part of any contract.

## Integration setup

The rules that keep the suite trustworthy:

- **One database, dedicated to tests.** `DATABASE_URL` in `.env.test` points at `app_test`. Add a
  guard in setup that refuses to run if the database name doesn't end in `_test` — the day that
  guard fires, it will have saved your development data.
- **Migrate once** in a global setup, not per file.
- **Truncate between tests**, don't drop and recreate:
  `truncate table a, b, c restart identity cascade;` — fast, and resets sequences.
- **Never share state between tests.** No `beforeAll` that creates a user every test then mutates.
  Order-dependent tests are the reason "it passes locally" happens.
- **Close the pool in teardown** or Vitest hangs on the open handle.
- Run integration tests with `singleFork` / no parallelism unless each worker gets its own database.
  Parallel tests truncating the same tables produce flakes that look like real bugs.

## Route test pattern

```ts
import request from 'supertest';
import { app } from '../../app.js';

describe('POST /api/v1/users', () => {
  it('creates a user', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .send({ email: 'ada@example.com', password: 'correct-horse-battery', name: 'Ada' })
      .expect(201);

    expect(res.body).toMatchObject({ email: 'ada@example.com', name: 'Ada' });
    expect(res.body).not.toHaveProperty('passwordHash');   // assert the absence too
  });

  it('rejects a duplicate email', async () => {
    await createUser({ email: 'ada@example.com' });
    const res = await request(app).post('/api/v1/users').send({ … }).expect(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });
});
```

Note `app` is imported without `listen()` — Supertest binds an ephemeral port itself. That's why
`app.ts` and `index.ts` are separate files.

## Coverage requirement per endpoint

Every endpoint gets, at minimum:

1. **Happy path** — correct status, correct body shape.
2. **Validation failure** — 400 with `VALIDATION_ERROR` and the offending field in `details`.
3. **Auth** — 401 without a token; 403 with a valid token lacking permission.
4. **Not found** — 404 for an id that doesn't exist (and for one that exists but isn't the caller's,
   where leaking existence would be wrong).
5. **The interesting conflict** — duplicate, already-applied, wrong-state transition.

And assert what must *not* be there: no `passwordHash`, no internal ids, no stack trace in the 500
body.

## Unit test pattern

```ts
vi.mock('./users.repository.js');

it('throws EMAIL_TAKEN when the email exists', async () => {
  vi.mocked(usersRepository.findByEmail).mockResolvedValue(existingUser);
  await expect(registerUser(input)).rejects.toThrow(ConflictError);
});
```

Unit-test a service when it has real logic: branching, ordering, a rule with edge cases. A service
that only forwards to the repository is already covered by the route test — testing it twice adds
maintenance, not confidence.

## What not to test

- Zod itself, Express itself, `pg` itself.
- Getters, mappers with no logic, or that a constant equals itself.
- Implementation details: "the repository was called once with these arguments" locks the test to
  the current structure. Assert the observable outcome instead.

Coverage percentage is not a goal. An endpoint with the five cases above at 70% coverage is in far
better shape than 100% coverage of trivia.

## Failing tests

Never mark work complete with failing or skipped tests, and never `.skip` a test to make a run
green. If a test is failing, report the actual output. A flaky test is a bug — usually shared state
or parallelism against one database.

## Later: Testcontainers

Once managing `app_test` by hand is genuinely annoying, Testcontainers spins up a throwaway Postgres
per run — no local setup, correct isolation, works identically in CI. It replaces the setup file's
connection logic and nothing else. Don't adopt it before the manual version has been felt; it's much
easier to trust once you know what it's automating.