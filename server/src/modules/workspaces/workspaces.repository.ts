import { pool } from '../../db/pool.js';
import type { Queryable } from '../../db/transaction.js';
import type { Workspace, WorkspaceRow } from './workspaces.types.js';

/**
 * The only place workspace SQL lives. Every value is bound with `$n` — never interpolated, not even
 * a uuid that "came from a validated route param".
 */

/**
 * Row → entity, in one function. Everything above this layer sees `ownerId`, never `owner_id`, and
 * an ISO string, never a `Date`. Doing this once per module means a column rename is a one-line
 * change rather than a search across the codebase.
 */
function toWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    ownerId: row.owner_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function findById(id: string, client: Queryable = pool): Promise<Workspace | null> {
  const { rows } = await client.query<WorkspaceRow>(
    `select id, slug, name, owner_id, created_at, updated_at
       from workspaces
      where id = $1`,
    [id],
  );

  const row = rows[0];
  return row ? toWorkspace(row) : null;
}
