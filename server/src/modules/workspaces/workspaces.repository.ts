import { pool } from '../../db/pool.js';
import type { Queryable } from '../../db/transaction.js';
import type {
  Workspace,
  WorkspaceMembership,
  WorkspaceRole,
  WorkspaceRow,
} from './workspaces.types.js';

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

/**
 * The authorization query. It answers "is this person in this workspace, and as what?" in one index
 * lookup — the composite primary key `(workspace_id, user_id)` is exactly this access pattern, which
 * is why the table was designed that way rather than with a surrogate id.
 *
 * A null result deliberately covers two cases at once: the workspace does not exist, and the
 * workspace exists but this user is not in it. Callers must answer 404 for both, or the difference
 * between them tells an outsider which workspace ids are real.
 */
export async function findMembership(
  workspaceId: string,
  userId: string,
  client: Queryable = pool,
): Promise<WorkspaceMembership | null> {
  const { rows } = await client.query<{
    workspace_id: string;
    user_id: string;
    role: WorkspaceRole;
  }>(
    `select workspace_id, user_id, role
       from workspace_members
      where workspace_id = $1 and user_id = $2`,
    [workspaceId, userId],
  );

  const row = rows[0];
  return row ? { workspaceId: row.workspace_id, userId: row.user_id, role: row.role } : null;
}
