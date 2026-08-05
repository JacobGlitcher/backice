import { pool } from '../../db/pool.js';
import type { Queryable } from '../../db/transaction.js';
import type { CreateProjectInput, ListProjectsQuery, ProjectSort } from './projects.schemas.js';
import type { Project, ProjectRow } from './projects.types.js';

/** Every select names its columns. `select *` would silently start leaking any column added later. */
const COLUMNS = `id, workspace_id, key, name, description, archived_at, created_at, updated_at`;

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    key: row.key,
    name: row.name,
    description: row.description,
    archivedAt: row.archived_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * The sort allowlist, resolved to literal SQL.
 *
 * LEARNING: `order by $1` does not work. Bound parameters are *values*; an `ORDER BY` clause needs
 * an *identifier*, and Postgres will not substitute one. That is why this is the one place a query
 * is assembled by string concatenation — and why the only strings that may be concatenated are the
 * ones written right here. The Zod enum guarantees the key is one of these five.
 *
 * `id` is appended as a tiebreaker: without it, two projects sharing a `created_at` can swap places
 * between page 1 and page 2, and a row is silently skipped or shown twice.
 */
const ORDER_BY: Record<ProjectSort, string> = {
  'createdAt:desc': 'created_at desc, id desc',
  'createdAt:asc': 'created_at asc, id asc',
  'name:asc': 'name asc, id asc',
  'name:desc': 'name desc, id asc',
  'key:asc': 'key asc, id asc',
};

interface ListFilters {
  workspaceId: string;
  q?: string | undefined;
  archived?: boolean | undefined;
}

/**
 * Builds the shared `where` clause for the page query and the count query, so the two can never
 * drift apart and report a total that doesn't match the rows.
 *
 * The `$${params.length}` interpolation looks alarming and is not: what gets embedded is a
 * placeholder number this function generated, while every *value* goes into `params` and is bound
 * by the driver. The condition fragments themselves are literals written here.
 */
function buildWhere(filters: ListFilters): { where: string; params: unknown[] } {
  const conditions = ['workspace_id = $1'];
  const params: unknown[] = [filters.workspaceId];

  if (filters.q !== undefined) {
    params.push(filters.q);
    // The wildcards are added in SQL around the bound value. Note that `%` and `_` typed by the
    // user still act as wildcards — harmless, not injectable, and the reason real search is an
    // Elasticsearch conversation rather than a cleverer `like`.
    conditions.push(`name ilike '%' || $${params.length} || '%'`);
  }

  if (filters.archived !== undefined) {
    params.push(filters.archived);
    conditions.push(`(archived_at is not null) = $${params.length}`);
  }

  return { where: conditions.join(' and '), params };
}

export async function findAll(
  filters: ListFilters & Pick<ListProjectsQuery, 'page' | 'limit' | 'sort'>,
  client: Queryable = pool,
): Promise<Project[]> {
  const { where, params } = buildWhere(filters);

  params.push(filters.limit);
  const limitParam = `$${params.length}`;
  params.push((filters.page - 1) * filters.limit);
  const offsetParam = `$${params.length}`;

  const { rows } = await client.query<ProjectRow>(
    `select ${COLUMNS}
       from projects
      where ${where}
      order by ${ORDER_BY[filters.sort]}
      limit ${limitParam} offset ${offsetParam}`,
    params,
  );

  return rows.map(toProject);
}

/**
 * A second query with the same `where`. Offset pagination needs a total to compute `totalPages`,
 * and there is no way to get it from the page query itself. It costs a full scan of the matching
 * rows — fine at this size, and the reason keyset pagination exists when it stops being fine.
 */
export async function count(filters: ListFilters, client: Queryable = pool): Promise<number> {
  const { where, params } = buildWhere(filters);

  const { rows } = await client.query<{ count: number }>(
    `select count(*)::int as count from projects where ${where}`,
    params,
  );

  return rows[0]?.count ?? 0;
}

export async function findById(id: string, client: Queryable = pool): Promise<Project | null> {
  const { rows } = await client.query<ProjectRow>(`select ${COLUMNS} from projects where id = $1`, [
    id,
  ]);

  const row = rows[0];
  return row ? toProject(row) : null;
}

export async function insert(
  input: CreateProjectInput & { workspaceId: string },
  client: Queryable = pool,
): Promise<Project> {
  // `returning` rather than a follow-up select: one round trip, and the row is guaranteed to be the
  // one just written — a separate select could read a version someone else has already changed.
  const { rows } = await client.query<ProjectRow>(
    `insert into projects (workspace_id, key, name, description)
     values ($1, $2, $3, $4)
     returning ${COLUMNS}`,
    [input.workspaceId, input.key, input.name, input.description ?? null],
  );

  const row = rows[0];
  if (!row) {
    throw new Error('insert into projects returned no row');
  }
  return toProject(row);
}

interface UpdateFields {
  name?: string | undefined;
  description?: string | null | undefined;
  archived?: boolean | undefined;
}

/** Returns null when no row matched, which the service turns into a 404. */
export async function update(
  id: string,
  fields: UpdateFields,
  client: Queryable = pool,
): Promise<Project | null> {
  const assignments: string[] = [];
  const params: unknown[] = [];

  // Only the keys actually present are written. `undefined` means "not mentioned"; an explicit
  // `null` description means "clear it" — which is why the check is `!== undefined` and not a
  // truthiness test that would quietly ignore both.
  if (fields.name !== undefined) {
    params.push(fields.name);
    assignments.push(`name = $${params.length}`);
  }

  if (fields.description !== undefined) {
    params.push(fields.description);
    assignments.push(`description = $${params.length}`);
  }

  if (fields.archived !== undefined) {
    params.push(fields.archived);
    // `coalesce` keeps the original archive time when something is archived twice, so a repeated
    // PATCH is idempotent instead of quietly rewriting history.
    assignments.push(
      `archived_at = case when $${params.length} then coalesce(archived_at, now()) else null end`,
    );
  }

  if (assignments.length === 0) {
    // The schema's `.refine` already rejects an empty body; this is the belt to that braces.
    return findById(id, client);
  }

  params.push(id);

  // `updated_at` is not set here — the trigger from migration 0002 owns it.
  const { rows } = await client.query<ProjectRow>(
    `update projects
        set ${assignments.join(', ')}
      where id = $${params.length}
      returning ${COLUMNS}`,
    params,
  );

  const row = rows[0];
  return row ? toProject(row) : null;
}

/** Returns whether a row was actually deleted, so the service can answer 404 rather than 204. */
export async function deleteById(id: string, client: Queryable = pool): Promise<boolean> {
  const result = await client.query('delete from projects where id = $1', [id]);
  return (result.rowCount ?? 0) > 0;
}
