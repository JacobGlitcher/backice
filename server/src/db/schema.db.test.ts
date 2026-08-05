import { describe, expect, it } from 'vitest';
import { pool } from './pool.js';

/**
 * Tests for the *schema*, not for any code.
 *
 * Constraints and `on delete` rules are decisions, and a decision that nothing checks quietly stops
 * being true — someone adds a migration, cascade becomes restrict, and you find out when a delete
 * fails in production. These tests are the record of what the schema is supposed to guarantee.
 *
 * Nothing here mocks anything. A mocked `pg` would happily let a duplicate email through, which is
 * exactly the bug being guarded against (ADR-005).
 */

/** Postgres SQLSTATE codes. Worth knowing by sight — they appear in every driver, in every language. */
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';

/** Returns the SQLSTATE of the error a query raised, or undefined if it unexpectedly succeeded. */
async function sqlstateOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code;
  }
}

function only<T>(rows: T[]): T {
  const row = rows[0];
  if (!row) {
    throw new Error('expected exactly one row, got none');
  }
  return row;
}

async function createUser(email: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into users (email, name, password_hash) values ($1, $2, 'not-a-real-hash') returning id`,
    [email, email],
  );
  return only(rows).id;
}

async function createWorkspace(ownerId: string, slug = 'acme'): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    // One placeholder per column, even when the value repeats: `values ($1, $1, $2)` makes Postgres
    // deduce a single type for $1 from two columns of different types (citext and text) and it
    // gives up with "inconsistent types deduced for parameter $1".
    `insert into workspaces (slug, name, owner_id) values ($1, $2, $3) returning id`,
    [slug, slug, ownerId],
  );
  return only(rows).id;
}

async function createProject(workspaceId: string, key = 'API'): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into projects (workspace_id, key, name) values ($1, $2, $3) returning id`,
    [workspaceId, key, key],
  );
  return only(rows).id;
}

/**
 * `number` is `not null` with no default (migration 0008), so it must be supplied. The application
 * allocates it under a row lock; these tests only need it to be unique per project.
 */
async function createTask(
  projectId: string,
  createdBy: string,
  assigneeId: string | null = null,
  number = 1,
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into tasks (project_id, title, created_by, assignee_id, number)
     values ($1, 'a task', $2, $3, $4) returning id`,
    [projectId, createdBy, assigneeId, number],
  );
  return only(rows).id;
}

async function countOf(table: 'projects' | 'tasks' | 'comments'): Promise<number> {
  // The table name is a literal from a union type, never user input — an identifier cannot be a
  // bound parameter, so the only safe source for one is code.
  const { rows } = await pool.query<{ count: number }>(
    `select count(*)::int as count from ${table}`,
  );
  return only(rows).count;
}

describe('users', () => {
  it('treats email as case-insensitive', async () => {
    await createUser('Ada@Example.com');

    const code = await sqlstateOf(() => createUser('ada@example.com'));

    expect(code).toBe(UNIQUE_VIOLATION);
  });

  it('rejects a role outside the allowed set', async () => {
    const code = await sqlstateOf(() =>
      pool.query(
        `insert into users (email, name, password_hash, role)
         values ('x@example.com', 'x', 'h', $1)`,
        ['superuser'],
      ),
    );

    expect(code).toBe(CHECK_VIOLATION);
  });

  it('moves updated_at forward on update, but leaves created_at alone', async () => {
    const id = await createUser('ada@example.com');
    const fresh = only(
      (
        await pool.query<{ equal: boolean }>(
          'select updated_at = created_at as equal from users where id = $1',
          [id],
        )
      ).rows,
    );
    expect(fresh.equal).toBe(true);

    await pool.query('update users set name = $2 where id = $1', [id, 'Ada L.']);

    // Compared in SQL, not JavaScript: Postgres timestamps are microsecond precision and a JS Date
    // is milliseconds, so two writes inside the same millisecond would look identical here.
    const after = only(
      (
        await pool.query<{ bumped: boolean }>(
          'select updated_at > created_at as bumped from users where id = $1',
          [id],
        )
      ).rows,
    );

    // The trigger is what does this. Without it `updated_at` would keep its INSERT default forever.
    expect(after.bumped).toBe(true);
  });
});

describe('workspace_members', () => {
  it('rejects the same user twice in one workspace', async () => {
    const userId = await createUser('ada@example.com');
    const workspaceId = await createWorkspace(userId);
    const add = () =>
      pool.query(
        `insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`,
        [workspaceId, userId],
      );

    await add();

    // The composite primary key is what makes this true. A service-level "is this user already a
    // member?" check would let two concurrent requests both pass.
    expect(await sqlstateOf(add)).toBe(UNIQUE_VIOLATION);
  });

  it('rejects a role outside the allowed set', async () => {
    const userId = await createUser('ada@example.com');
    const workspaceId = await createWorkspace(userId);

    const code = await sqlstateOf(() =>
      pool.query(
        `insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)`,
        [workspaceId, userId, 'superuser'],
      ),
    );

    expect(code).toBe(CHECK_VIOLATION);
  });
});

describe('delete behaviour', () => {
  it('cascades a deleted workspace down to projects, tasks and comments', async () => {
    const userId = await createUser('ada@example.com');
    const workspaceId = await createWorkspace(userId);
    const projectId = await createProject(workspaceId);
    const taskId = await createTask(projectId, userId);
    await pool.query(`insert into comments (task_id, author_id, body) values ($1, $2, 'hi')`, [
      taskId,
      userId,
    ]);

    // Deleting the workspace removes three levels of children. Say that out loud before choosing
    // `on delete cascade` — it is four tables' worth of rows behind one statement.
    await pool.query('delete from workspaces where id = $1', [workspaceId]);

    expect(await countOf('projects')).toBe(0);
    expect(await countOf('tasks')).toBe(0);
    expect(await countOf('comments')).toBe(0);
  });

  it('unassigns tasks when their assignee is deleted, without deleting the work', async () => {
    const ownerId = await createUser('ada@example.com');
    const assigneeId = await createUser('grace@example.com');
    const workspaceId = await createWorkspace(ownerId);
    const projectId = await createProject(workspaceId);
    const taskId = await createTask(projectId, ownerId, assigneeId);

    await pool.query('delete from users where id = $1', [assigneeId]);

    const task = only(
      (
        await pool.query<{ assignee_id: string | null }>(
          'select assignee_id from tasks where id = $1',
          [taskId],
        )
      ).rows,
    );
    expect(task.assignee_id).toBeNull();
    expect(await countOf('tasks')).toBe(1);
  });

  it('refuses to delete a user who created a task', async () => {
    const userId = await createUser('ada@example.com');
    const workspaceId = await createWorkspace(userId);
    const projectId = await createProject(workspaceId);
    await createTask(projectId, userId);

    const code = await sqlstateOf(() => pool.query('delete from users where id = $1', [userId]));

    // `restrict` on tasks.created_by. This is why real systems soft-delete people rather than
    // removing the row: authorship is history, and history is not deletable.
    expect(code).toBe(FOREIGN_KEY_VIOLATION);
  });
});

describe('tasks', () => {
  it('rejects an unknown status', async () => {
    const userId = await createUser('ada@example.com');
    const projectId = await createProject(await createWorkspace(userId));

    const code = await sqlstateOf(() =>
      pool.query(
        `insert into tasks (project_id, title, created_by, status, number)
         values ($1, 't', $2, $3, 1)`,
        [projectId, userId, 'almost_done'],
      ),
    );

    expect(code).toBe(CHECK_VIOLATION);
  });

  it('scopes project keys to a workspace rather than globally', async () => {
    const userId = await createUser('ada@example.com');
    const first = await createWorkspace(userId, 'acme');
    const second = await createWorkspace(userId, 'globex');

    await createProject(first, 'API');

    // Same key, different workspace: allowed. Same key, same workspace: not.
    await expect(createProject(second, 'API')).resolves.toBeTypeOf('string');
    expect(await sqlstateOf(() => createProject(first, 'API'))).toBe(UNIQUE_VIOLATION);
  });

  it('rejects a lowercase project key', async () => {
    const userId = await createUser('ada@example.com');
    const workspaceId = await createWorkspace(userId);

    expect(await sqlstateOf(() => createProject(workspaceId, 'api'))).toBe(CHECK_VIOLATION);
  });
});
