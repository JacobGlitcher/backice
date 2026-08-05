import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { Queryable } from '../../db/transaction.js';
import * as workspacesRepository from './workspaces.repository.js';
import type { Workspace, WorkspaceMembership, WorkspaceRole } from './workspaces.types.js';

/**
 * Authorization for this domain is a *join*, not a column — see ADR-006. Answering "may this person
 * touch this task?" means walking task → project → workspace → membership, which needs a database
 * read, which is why it cannot live in `authorize` middleware and lives here instead.
 *
 * There is no workspace CRUD yet: creating one needs an owner, and until Milestone 3 there was no
 * authenticated user. Now that there is, it is the obvious next module.
 */

/** Roles allowed to change things. A viewer may read the workspace and nothing more. */
export const WRITE_ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'member'];

/** Every role, i.e. "any member at all". */
export const READ_ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'member', 'viewer'];

export async function getWorkspaceOrThrow(id: string, client?: Queryable): Promise<Workspace> {
  const workspace = await workspacesRepository.findById(id, client);

  if (!workspace) {
    throw new NotFoundError('Workspace');
  }

  return workspace;
}

/** Null when the workspace does not exist *or* the user is not in it — callers must not distinguish. */
export async function findMembership(
  workspaceId: string,
  userId: string,
  client?: Queryable,
): Promise<WorkspaceMembership | null> {
  return workspacesRepository.findMembership(workspaceId, userId, client);
}

/**
 * The guard for anything scoped to a workspace.
 *
 * The two failure modes are deliberately different:
 *
 * - **not a member → 404.** A 403 would confirm the workspace exists, which lets an outsider probe
 *   ids until one comes back "forbidden". When existence itself is private, hide it.
 * - **a member with the wrong role → 403.** They already know the workspace exists — they are in
 *   it — so there is nothing left to leak, and 403 is the honest answer.
 */
export async function requireMembership(
  workspaceId: string,
  userId: string,
  allowed: readonly WorkspaceRole[],
  client?: Queryable,
): Promise<WorkspaceMembership> {
  const membership = await findMembership(workspaceId, userId, client);

  if (!membership) {
    throw new NotFoundError('Workspace');
  }

  if (!allowed.includes(membership.role)) {
    throw new ForbiddenError(`Your role in this workspace (${membership.role}) cannot do that`);
  }

  return membership;
}
