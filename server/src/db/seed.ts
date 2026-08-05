import argon2 from 'argon2';
import { pool } from './pool.js';
import { withTransaction, type Queryable } from './transaction.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Development data.
 *
 * Two properties this file has to have:
 *
 * 1. **Idempotent.** Running it twice produces the same database, not duplicates. That means an
 *    `on conflict` clause on every insert, keyed on something stable.
 * 2. **Atomic.** It writes across six tables, so it runs in one transaction — a seed that fails
 *    halfway leaves a database that looks seeded but isn't, which is worse than an empty one.
 *
 * NOTE: this script talks to `pg` directly, which the layering rules forbid for routes and
 * services. Scripts are the deliberate exception, the same way `migrate.ts` is. Once repositories
 * exist (Milestone 2) this could be rewritten on top of them.
 */

// Fixture data, not a secret: the seed refuses to run against production, and these accounts only
// ever exist in a local database. The password is deliberately never logged — see CLAUDE.md §5.
// Log in as ada@example.com / dev-password-123 once auth exists (Milestone 3).
const SEED_PASSWORD = 'dev-password-123';

const USERS = [
  { key: 'ada', email: 'ada@example.com', name: 'Ada Lovelace' },
  { key: 'grace', email: 'grace@example.com', name: 'Grace Hopper' },
  { key: 'linus', email: 'linus@example.com', name: 'Linus Torvalds' },
] as const;

type UserKey = (typeof USERS)[number]['key'];

const MEMBERSHIPS: Array<{ user: UserKey; role: string }> = [
  { user: 'ada', role: 'owner' },
  { user: 'grace', role: 'member' },
  { user: 'linus', role: 'viewer' },
];

const PROJECTS = [
  { key: 'API', name: 'Platform API', description: 'The backend everyone depends on.' },
  { key: 'WEB', name: 'Web client', description: null },
] as const;

type ProjectKey = (typeof PROJECTS)[number]['key'];

/**
 * Tasks and comments have no natural unique key — two tasks may legitimately share a title — so
 * they carry fixed ids instead and conflict on the primary key. Deterministic fixture ids are also
 * what lets a test refer to "the seeded task" without querying for it first.
 */
const TASKS: Array<{
  id: string;
  project: ProjectKey;
  title: string;
  status: string;
  priority: string;
  assignee: UserKey | null;
  createdDaysAgo: number;
  dueInDays: number | null;
}> = [
  {
    id: '11111111-1111-4111-8111-000000000001',
    project: 'API',
    title: 'Design the workspace schema',
    status: 'done',
    priority: 'high',
    assignee: 'ada',
    createdDaysAgo: 21,
    dueInDays: null,
  },
  {
    id: '11111111-1111-4111-8111-000000000002',
    project: 'API',
    title: 'Add refresh token rotation',
    status: 'in_progress',
    priority: 'urgent',
    assignee: 'ada',
    createdDaysAgo: 14,
    dueInDays: 3,
  },
  {
    id: '11111111-1111-4111-8111-000000000003',
    project: 'API',
    title: 'Paginate the task list',
    status: 'todo',
    priority: 'medium',
    assignee: 'grace',
    createdDaysAgo: 9,
    dueInDays: 10,
  },
  {
    id: '11111111-1111-4111-8111-000000000004',
    project: 'API',
    title: 'Rate limit the login endpoint',
    status: 'todo',
    priority: 'high',
    assignee: null,
    createdDaysAgo: 7,
    dueInDays: null,
  },
  {
    id: '11111111-1111-4111-8111-000000000005',
    project: 'API',
    title: 'Investigate slow task query',
    status: 'blocked',
    priority: 'low',
    assignee: 'grace',
    createdDaysAgo: 4,
    dueInDays: null,
  },
  {
    id: '11111111-1111-4111-8111-000000000006',
    project: 'WEB',
    title: 'Task board drag and drop',
    status: 'todo',
    priority: 'medium',
    assignee: 'linus',
    createdDaysAgo: 12,
    dueInDays: 21,
  },
  {
    id: '11111111-1111-4111-8111-000000000007',
    project: 'WEB',
    title: 'Empty states for every list',
    status: 'in_progress',
    priority: 'low',
    assignee: 'linus',
    createdDaysAgo: 5,
    dueInDays: null,
  },
  {
    id: '11111111-1111-4111-8111-000000000008',
    project: 'WEB',
    title: 'Wire up the health page',
    status: 'done',
    priority: 'low',
    assignee: null,
    createdDaysAgo: 2,
    dueInDays: null,
  },
];

const COMMENTS: Array<{ id: string; task: string; author: UserKey; body: string }> = [
  {
    id: '22222222-2222-4222-8222-000000000001',
    task: '11111111-1111-4111-8111-000000000002',
    author: 'grace',
    body: 'Rotation needs the old token invalidated in the same transaction as the new one.',
  },
  {
    id: '22222222-2222-4222-8222-000000000002',
    task: '11111111-1111-4111-8111-000000000002',
    author: 'ada',
    body: 'Agreed. Storing only the hash, so a database leak does not hand out live sessions.',
  },
  {
    id: '22222222-2222-4222-8222-000000000003',
    task: '11111111-1111-4111-8111-000000000005',
    author: 'grace',
    body: 'Sequential scan on tasks. Suspect the missing (project_id, status) index.',
  },
];

/**
 * `noUncheckedIndexedAccess` makes `rows[0]` possibly-undefined, which is correct: a query that
 * should return a row is an assumption, not a guarantee. Asserting it away with `!` would hide a
 * real failure behind a `TypeError` several lines later; this turns it into a sentence.
 */
function firstRow<T>(rows: T[], what: string): T {
  const row = rows[0];
  if (!row) {
    throw new Error(`expected ${what} to return a row, got none`);
  }
  return row;
}

/**
 * LEARNING: `on conflict (email) do nothing` combined with `returning id` returns *zero rows* when
 * the conflict fires — nothing was written, so there is nothing to return, and the second run of
 * this seed would blow up on `rows[0]`. `do update` always produces a row, which is why the upsert
 * form is the one that composes with `returning`.
 */
async function upsertUser(
  client: Queryable,
  user: { email: string; name: string },
  passwordHash: string,
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into users (email, name, password_hash)
     values ($1, $2, $3)
     on conflict (email) do update set name = excluded.name
     returning id`,
    [user.email, user.name, passwordHash],
  );
  return firstRow(rows, 'upsertUser').id;
}

async function upsertWorkspace(
  client: Queryable,
  workspace: { slug: string; name: string; ownerId: string },
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into workspaces (slug, name, owner_id)
     values ($1, $2, $3)
     on conflict (slug) do update set name = excluded.name
     returning id`,
    [workspace.slug, workspace.name, workspace.ownerId],
  );
  return firstRow(rows, 'upsertWorkspace').id;
}

async function upsertProject(
  client: Queryable,
  project: { workspaceId: string; key: string; name: string; description: string | null },
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into projects (workspace_id, key, name, description)
     values ($1, $2, $3, $4)
     on conflict (workspace_id, key) do update set name = excluded.name
     returning id`,
    [project.workspaceId, project.key, project.name, project.description],
  );
  return firstRow(rows, 'upsertProject').id;
}

async function seed(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('refusing to seed a production database');
  }

  logger.info({ database: new URL(env.DATABASE_URL).pathname.slice(1) }, 'seeding');

  // Hash once: argon2id is deliberately slow — that is its entire job — and all three fixture
  // accounts share a password. Hashing per user would triple the runtime for no benefit.
  const passwordHash = await argon2.hash(SEED_PASSWORD, { type: argon2.argon2id });

  // The workspace id is returned so it can be logged: there is no endpoint that lists workspaces
  // (that needs "whose workspaces?", which needs auth), so the UI asks you to paste it in.
  const workspaceId = await withTransaction(async (client) => {
    const userIds = new Map<UserKey, string>();
    for (const user of USERS) {
      userIds.set(user.key, await upsertUser(client, user, passwordHash));
    }

    const ownerId = userIds.get('ada');
    if (!ownerId) throw new Error('seed users were not created');

    const workspaceId = await upsertWorkspace(client, {
      slug: 'acme',
      name: 'Acme',
      ownerId,
    });

    for (const membership of MEMBERSHIPS) {
      await client.query(
        `insert into workspace_members (workspace_id, user_id, role)
         values ($1, $2, $3)
         on conflict (workspace_id, user_id) do update set role = excluded.role`,
        [workspaceId, userIds.get(membership.user), membership.role],
      );
    }

    const projectIds = new Map<ProjectKey, string>();
    for (const project of PROJECTS) {
      projectIds.set(project.key, await upsertProject(client, { workspaceId, ...project }));
    }

    // Per-project counters, mirroring what the API allocates under a row lock at runtime. The seed
    // can get away with counting in JavaScript because it is the only writer.
    const nextNumber = new Map<ProjectKey, number>();

    for (const task of TASKS) {
      const number = (nextNumber.get(task.project) ?? 0) + 1;
      nextNumber.set(task.project, number);

      await client.query(
        // make_interval keeps the offsets parameterized. Building "now() - interval '9 days'" by
        // string concatenation would work here and still be wrong — the habit is the point.
        // make_interval(days => null) is null, and now() + null is null, so an undated task needs
        // no special case.
        `insert into tasks
           (id, project_id, title, status, priority, assignee_id, created_at, due_at, created_by,
            number)
         values
           ($1, $2, $3, $4, $5, $6,
            now() - make_interval(days => $7::int),
            now() + make_interval(days => $8::int),
            $9, $10)
         on conflict (id) do nothing`,
        [
          task.id,
          projectIds.get(task.project),
          task.title,
          task.status,
          task.priority,
          task.assignee === null ? null : userIds.get(task.assignee),
          task.createdDaysAgo,
          task.dueInDays,
          ownerId,
          number,
        ],
      );
    }

    for (const comment of COMMENTS) {
      await client.query(
        `insert into comments (id, task_id, author_id, body)
         values ($1, $2, $3, $4)
         on conflict (id) do nothing`,
        [comment.id, comment.task, userIds.get(comment.author), comment.body],
      );
    }

    return workspaceId;
  });

  logger.info(
    {
      workspaceId,
      users: USERS.length,
      workspaces: 1,
      members: MEMBERSHIPS.length,
      projects: PROJECTS.length,
      tasks: TASKS.length,
      comments: COMMENTS.length,
    },
    'seed complete',
  );
}

try {
  await seed();
} catch (err) {
  logger.error({ err }, 'seed failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
