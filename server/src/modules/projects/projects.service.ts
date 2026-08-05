import { isForeignKeyViolation, isUniqueViolation } from '../../db/pg-errors.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import { paginated, type Paginated } from '../../shared/http.js';
import type { AuthUser } from '../../shared/types.js';
import * as workspacesService from '../workspaces/workspaces.service.js';
import { READ_ROLES, WRITE_ROLES } from '../workspaces/workspaces.service.js';
import * as projectsRepository from './projects.repository.js';
import type {
  CreateProjectInput,
  ListProjectsQuery,
  UpdateProjectInput,
} from './projects.schemas.js';
import type { Project } from './projects.types.js';

/**
 * Business rules only. No `req`, no `res`, no status codes — every failure is a typed error that
 * the error middleware formats.
 *
 * Every exported function takes the `actor` and checks their access. That repetition is the point:
 * an ownership check that exists on the read route and is forgotten on delete is an IDOR, which is
 * the most common real-world API vulnerability. There is no "already checked upstream" here.
 */

/** The unique index behind `unique (workspace_id, key)` in migration 0004. */
const PROJECT_KEY_CONSTRAINT = 'projects_workspace_id_key_key';

/**
 * Loads a project and proves the actor may touch it, walking project → workspace → membership.
 *
 * A non-member gets `Project not found`, not `Workspace not found` and not a 403: from outside, an
 * id they may not see must be indistinguishable from an id that does not exist. Guessing a uuid
 * must never be rewarded with information.
 */
async function loadProjectFor(
  id: string,
  actor: AuthUser,
  allowed: readonly (typeof READ_ROLES)[number][],
): Promise<Project> {
  const project = await projectsRepository.findById(id);

  if (!project) {
    throw new NotFoundError('Project');
  }

  const membership = await workspacesService.findMembership(project.workspaceId, actor.id);

  if (!membership) {
    throw new NotFoundError('Project');
  }

  if (!allowed.includes(membership.role)) {
    throw new ForbiddenError(`Your role in this workspace (${membership.role}) cannot do that`);
  }

  return project;
}

export async function listProjects(
  workspaceId: string,
  actor: AuthUser,
  query: ListProjectsQuery,
): Promise<Paginated<Project>> {
  // 404 covers both "no such workspace" and "not your workspace"; a member with any role may read.
  await workspacesService.requireMembership(workspaceId, actor.id, READ_ROLES);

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
  actor: AuthUser,
  input: CreateProjectInput,
): Promise<Project> {
  await workspacesService.requireMembership(workspaceId, actor.id, WRITE_ROLES);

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

export async function getProject(id: string, actor: AuthUser): Promise<Project> {
  return loadProjectFor(id, actor, READ_ROLES);
}

export async function updateProject(
  id: string,
  actor: AuthUser,
  input: UpdateProjectInput,
): Promise<Project> {
  // Load-and-authorize first, then write. The update itself could still race with a delete, which
  // is why the null return below is handled rather than assumed impossible.
  await loadProjectFor(id, actor, WRITE_ROLES);

  const project = await projectsRepository.update(id, input);

  if (!project) {
    throw new NotFoundError('Project');
  }

  return project;
}

export async function deleteProject(id: string, actor: AuthUser): Promise<void> {
  // Deleting a project cascades to its tasks and their comments (ADR-008), so this check is the
  // only thing standing between a `viewer` and a lot of other people's work.
  await loadProjectFor(id, actor, WRITE_ROLES);

  const deleted = await projectsRepository.deleteById(id);

  if (!deleted) {
    throw new NotFoundError('Project');
  }
}
