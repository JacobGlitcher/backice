import { db } from '../../db/pool.js';
import type { Queryable } from '../../db/transaction.js';
import type { CreateTaskInput, ListTasksQuery, TaskSort } from './tasks.schemas.js';
import type { Task, TaskRow } from './tasks.types.js';

/**
 * Every select joins `projects` for the key, so the caller gets "API-14" rather than having to
 * assemble it. One join beats making every client know the format.
 */
const COLUMNS = `t.id, t.project_id, t.number, p.key as project_key, t.title, t.description,
                 t.status, t.priority, t.assignee_id, t.created_by, t.due_at,
                 t.created_at, t.updated_at`;

function toTask(row: TaskRow): Task {
  const task: Task = {
    id: row.id,
    projectId: row.project_id,
    number: row.number,
    reference: `${row.project_key}-${row.number}`,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    assigneeId: row.assignee_id,
    createdBy: row.created_by,
    dueAt: row.due_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };

  if (row.comment_count !== undefined) {
    // `count()` is bigint, which pg returns as a *string* — JavaScript numbers cannot hold the full
    // range, so the driver refuses to guess. Casting to ::int in SQL fixes it at the source; this
    // Number() is the belt to that braces.
    task.commentCount = Number(row.comment_count);
  }

  return task;
}

const ORDER_BY: Record<TaskSort, string> = {
  'createdAt:desc': 't.created_at desc, t.id desc',
  'createdAt:asc': 't.created_at asc, t.id asc',
  'number:asc': 't.number asc',
  'number:desc': 't.number desc',
  // Nulls last: a task with no due date is not the most urgent thing in the list.
  'dueAt:asc': 't.due_at asc nulls last, t.id asc',
};

interface ListFilters {
  projectId: string;
  status?: string | undefined;
  /** A uuid, or the literal 'none' meaning unassigned. */
  assigneeId?: string | undefined;
  q?: string | undefined;
}

function buildWhere(filters: ListFilters): { where: string; params: unknown[] } {
  const conditions = ['t.project_id = $1'];
  const params: unknown[] = [filters.projectId];

  if (filters.status !== undefined) {
    params.push(filters.status);
    conditions.push(`t.status = $${params.length}`);
  }

  if (filters.assigneeId === 'none') {
    conditions.push('t.assignee_id is null');
  } else if (filters.assigneeId !== undefined) {
    params.push(filters.assigneeId);
    conditions.push(`t.assignee_id = $${params.length}`);
  }

  if (filters.q !== undefined) {
    params.push(filters.q);
    conditions.push(`t.title ilike '%' || $${params.length} || '%'`);
  }

  return { where: conditions.join(' and '), params };
}

/**
 * The list, **with comment counts, in one query**.
 *
 * LEARNING: this is the N+1 fix. The natural implementation is to fetch 20 tasks and then loop,
 * running `select count(*) from comments where task_id = $1` for each — 21 round trips where one
 * would do, and it gets worse in exact proportion to the page size. See `findAllNaive` below for
 * what that costs.
 *
 * The join has to be a LEFT JOIN against a grouped subquery, not `join comments … group by`: an
 * inner join would silently drop every task that has no comments, turning a reporting query into a
 * filter. That mistake is easy to miss because the result still looks plausible.
 */
export async function findAll(
  filters: ListFilters & Pick<ListTasksQuery, 'page' | 'limit' | 'sort'>,
  client: Queryable = db,
): Promise<Task[]> {
  const { where, params } = buildWhere(filters);

  params.push(filters.limit);
  const limitParam = `$${params.length}`;
  params.push((filters.page - 1) * filters.limit);
  const offsetParam = `$${params.length}`;

  const { rows } = await client.query<TaskRow>(
    `select ${COLUMNS}, coalesce(c.comment_count, 0)::int as comment_count
       from tasks t
       join projects p on p.id = t.project_id
       left join (
         select task_id, count(*) as comment_count
           from comments
          group by task_id
       ) c on c.task_id = t.id
      where ${where}
      order by ${ORDER_BY[filters.sort]}
      limit ${limitParam} offset ${offsetParam}`,
    params,
  );

  return rows.map(toTask);
}

/**
 * The N+1, kept deliberately so the difference can be measured rather than asserted. Not used by
 * any route — `tasks.n-plus-one.db.test.ts` runs both and compares the query count.
 *
 * Nothing about this code looks wrong at a glance, which is the point: the loop is readable, each
 * query is fast, and the cost only appears once the page has rows in it.
 */
export async function findAllNaive(
  filters: ListFilters & Pick<ListTasksQuery, 'page' | 'limit' | 'sort'>,
  client: Queryable = db,
): Promise<Task[]> {
  const { where, params } = buildWhere(filters);

  params.push(filters.limit);
  const limitParam = `$${params.length}`;
  params.push((filters.page - 1) * filters.limit);
  const offsetParam = `$${params.length}`;

  const { rows } = await client.query<TaskRow>(
    `select ${COLUMNS}
       from tasks t
       join projects p on p.id = t.project_id
      where ${where}
      order by ${ORDER_BY[filters.sort]}
      limit ${limitParam} offset ${offsetParam}`,
    params,
  );

  const tasks: Task[] = [];
  for (const row of rows) {
    const counted = await client.query<{ count: number }>(
      'select count(*)::int as count from comments where task_id = $1',
      [row.id],
    );
    tasks.push(toTask({ ...row, comment_count: counted.rows[0]?.count ?? 0 }));
  }
  return tasks;
}

export async function count(filters: ListFilters, client: Queryable = db): Promise<number> {
  const { where, params } = buildWhere(filters);

  const { rows } = await client.query<{ count: number }>(
    `select count(*)::int as count
       from tasks t
      where ${where}`,
    params,
  );

  return rows[0]?.count ?? 0;
}

export async function findById(id: string, client: Queryable = db): Promise<Task | null> {
  const { rows } = await client.query<TaskRow>(
    `select ${COLUMNS}
       from tasks t
       join projects p on p.id = t.project_id
      where t.id = $1`,
    [id],
  );

  const row = rows[0];
  return row ? toTask(row) : null;
}

/**
 * Allocates the next per-project number and inserts, **inside the caller's transaction**.
 *
 * LEARNING: this is the classic lost update. Two requests both run `select max(number) + 1`, both
 * read 14, and both try to insert 15 — one gets a unique violation, or worse, without the
 * constraint, two tasks silently share a number.
 *
 * `select … for update` on the *project* row is what serialises them. The second transaction blocks
 * on that row until the first commits, then reads a state that already includes the first insert.
 * Locking the project rather than the tasks is deliberate: there is no row to lock for a task that
 * does not exist yet, and `max()` over an empty set locks nothing at all.
 *
 * The `client` parameter is not optional here. Allocating a number outside a transaction would be
 * the very bug this function exists to avoid, so the type makes it impossible to call carelessly.
 */
export async function insertWithNextNumber(
  input: CreateTaskInput & { projectId: string; createdBy: string },
  client: Queryable,
): Promise<Task> {
  // Take the lock first. Everything after this point, until commit, is the only writer for this
  // project's numbering.
  await client.query('select id from projects where id = $1 for update', [input.projectId]);

  const { rows } = await client.query<TaskRow>(
    `with next as (
       select coalesce(max(number), 0) + 1 as number from tasks where project_id = $1
     )
     insert into tasks (project_id, number, title, description, status, priority,
                        assignee_id, created_by, due_at)
     select $1, next.number, $2, $3,
            coalesce($4, 'todo'), coalesce($5, 'medium'),
            $6, $7, $8
       from next
     returning id, project_id, number, title, description, status, priority, assignee_id,
               created_by, due_at, created_at, updated_at,
               (select key from projects where id = $1) as project_key`,
    [
      input.projectId,
      input.title,
      input.description ?? null,
      input.status ?? null,
      input.priority ?? null,
      input.assigneeId ?? null,
      input.createdBy,
      input.dueAt ?? null,
    ],
  );

  const row = rows[0];
  if (!row) {
    throw new Error('insert into tasks returned no row');
  }
  return toTask(row);
}

interface UpdateFields {
  title?: string | undefined;
  description?: string | null | undefined;
  status?: string | undefined;
  priority?: string | undefined;
  assigneeId?: string | null | undefined;
  dueAt?: string | null | undefined;
}

export async function update(
  id: string,
  fields: UpdateFields,
  client: Queryable = db,
): Promise<Task | null> {
  const assignments: string[] = [];
  const params: unknown[] = [];

  // The map is written out rather than derived from Object.entries, because a loop over caller-
  // supplied keys is one refactor away from putting a client-controlled string into the SQL.
  const columns: Array<[keyof UpdateFields, string]> = [
    ['title', 'title'],
    ['description', 'description'],
    ['status', 'status'],
    ['priority', 'priority'],
    ['assigneeId', 'assignee_id'],
    ['dueAt', 'due_at'],
  ];

  for (const [field, column] of columns) {
    const value = fields[field];
    if (value !== undefined) {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    }
  }

  if (assignments.length === 0) {
    return findById(id, client);
  }

  params.push(id);

  const { rows } = await client.query<TaskRow>(
    `update tasks t
        set ${assignments.join(', ')}
      where t.id = $${params.length}
     returning t.id, t.project_id, t.number, t.title, t.description, t.status, t.priority,
               t.assignee_id, t.created_by, t.due_at, t.created_at, t.updated_at,
               (select key from projects where id = t.project_id) as project_key`,
    params,
  );

  const row = rows[0];
  return row ? toTask(row) : null;
}

export async function deleteById(id: string, client: Queryable = db): Promise<boolean> {
  const result = await client.query('delete from tasks where id = $1', [id]);
  return (result.rowCount ?? 0) > 0;
}

/** Used to validate an assignee: you may only assign work to someone in the workspace. */
export async function isWorkspaceMemberOfProject(
  projectId: string,
  userId: string,
  client: Queryable = db,
): Promise<boolean> {
  const { rows } = await client.query<{ ok: boolean }>(
    `select true as ok
       from projects p
       join workspace_members wm on wm.workspace_id = p.workspace_id
      where p.id = $1 and wm.user_id = $2`,
    [projectId, userId],
  );

  return rows.length > 0;
}
