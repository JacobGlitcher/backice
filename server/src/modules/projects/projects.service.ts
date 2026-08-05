import { isForeignKeyViolation, isUniqueViolation } from '../../db/pg-errors.js';
import { ConflictError, NotFoundError } from '../../shared/errors.js';
import { paginated, type Paginated } from '../../shared/http.js';
import * as workspacesService from '../workspaces/workspaces.service.js';
import * as projectsRepository from './projects.repository.js';
import type {
  CreateProjectInput,
  ListProjectsQuery,
  UpdateProjectInput,
} from './projects.schemas.js';
import type { Project } from './projects.types.js';

/**
 * Business rules only. No `req`, no `res`, no status codes — every failure is a typed error that
 * the error middleware formats. That is what makes these functions callable from a script, a job,
 * or (later) a WebSocket handler without inventing a fake request.
 */

/** The unique index behind `unique (workspace_id, key)` in migration 0004. */
const PROJECT_KEY_CONSTRAINT = 'projects_workspace_id_key_key';

export async function listProjects(
  workspaceId: string,
  query: ListProjectsQuery,
): Promise<Paginated<Project>> {
  // 404 for an unknown workspace rather than an empty page — "no projects" and "no such workspace"
  // are different answers, and a client that cannot tell them apart will show the wrong empty state.
  await workspacesService.getWorkspaceOrThrow(workspaceId);

  const filters = { workspaceId, q: query.q, archived: query.archived };

  // Independent queries, so they overlap instead of queueing. They take different connections from
  // the pool, which is fine here: neither writes, and a small count/page skew is not worth a
  // transaction. Inside `withTransaction` they would have to run sequentially on the one client.
  const [data, total] = await Promise.all([
    projectsRepository.findAll({
      ...filters,
      page: query.page,
      limit: query.limit,
      sort: query.sort,
    }),
    projectsRepository.count(filters),
  ]);

  return paginated(data, { page: query.page, limit: query.limit, total });
}

export async function createProject(
  workspaceId: string,
  input: CreateProjectInput,
): Promise<Project> {
  await workspacesService.getWorkspaceOrThrow(workspaceId);

  try {
    return await projectsRepository.insert({ ...input, workspaceId });
  } catch (err) {
    // LEARNING: no check-then-insert. "Is this key free?" followed by an insert is a race two
    // concurrent requests both win, and the second one gets a 500 from a constraint that was doing
    // its job. The database decides atomically; this translates its verdict into the contract.
    if (isUniqueViolation(err, PROJECT_KEY_CONSTRAINT)) {
      throw new ConflictError(
        'PROJECT_KEY_TAKEN',
        `A project with key "${input.key}" already exists in this workspace`,
      );
    }

    // The workspace passed the check above and was deleted before this insert landed. Rare, and
    // still the same answer the client would have got a moment earlier.
    if (isForeignKeyViolation(err)) {
      throw new NotFoundError('Workspace');
    }

    throw err;
  }
}

export async function getProject(id: string): Promise<Project> {
  const project = await projectsRepository.findById(id);

  if (!project) {
    throw new NotFoundError('Project');
  }

  return project;
}

export async function updateProject(id: string, input: UpdateProjectInput): Promise<Project> {
  // One statement, not read-then-write: the `where id = $n` either matches or it doesn't, and a
  // null return means the row is gone. A separate existence check would add a round trip and a race.
  const project = await projectsRepository.update(id, input);

  if (!project) {
    throw new NotFoundError('Project');
  }

  return project;
}

export async function deleteProject(id: string): Promise<void> {
  const deleted = await projectsRepository.deleteById(id);

  if (!deleted) {
    throw new NotFoundError('Project');
  }
}
