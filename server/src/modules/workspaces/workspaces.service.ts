import { NotFoundError } from '../../shared/errors.js';
import type { Queryable } from '../../db/transaction.js';
import * as workspacesRepository from './workspaces.repository.js';
import type { Workspace } from './workspaces.types.js';

/**
 * Only one use case so far: "give me this workspace or explain why not". Creating a workspace needs
 * an owner, and there is no authenticated user until Milestone 3 — so full CRUD waits for it.
 *
 * The thin wrapper still earns its place. "A missing workspace is a 404" is a business rule, not a
 * data-access fact, so it belongs above the repository (which returns `null` and says nothing about
 * HTTP). It is also where the workspace-membership check will go once auth exists, and every caller
 * will get that for free.
 */
export async function getWorkspaceOrThrow(id: string, client?: Queryable): Promise<Workspace> {
  const workspace = await workspacesRepository.findById(id, client);

  if (!workspace) {
    throw new NotFoundError('Workspace');
  }

  return workspace;
}
