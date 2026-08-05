import { withTransaction } from '../../db/transaction.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import { paginated, type Paginated } from '../../shared/http.js';
import type { AuthUser } from '../../shared/types.js';
import * as projectsRepository from '../projects/projects.repository.js';
import * as workspacesService from '../workspaces/workspaces.service.js';
import { READ_ROLES, WRITE_ROLES } from '../workspaces/workspaces.service.js';
import type { WorkspaceRole } from '../workspaces/workspaces.types.js';
import * as commentsRepository from './comments.repository.js';
import type { Comment } from './comments.repository.js';
import * as tasksRepository from './tasks.repository.js';
import type {
  CreateCommentInput,
  CreateTaskInput,
  ListCommentsQuery,
  ListTasksQuery,
  UpdateTaskInput,
} from './tasks.schemas.js';
import type { Task } from './tasks.types.js';

/**
 * A task is two joins away from the thing that grants permission — task → project → workspace →
 * membership — which is precisely why authorization cannot be middleware here.
 */

async function requireProjectAccess(
  projectId: string,
  actor: AuthUser,
  allowed: readonly WorkspaceRole[],
): Promise<void> {
  const project = await projectsRepository.findById(projectId);

  if (!project) {
    throw new NotFoundError('Project');
  }

  const membership = await workspacesService.findMembership(project.workspaceId, actor.id);

  if (!membership) {
    // Same 404 as a project that does not exist. See ADR-009.
    throw new NotFoundError('Project');
  }

  if (!allowed.includes(membership.role)) {
    throw new ForbiddenError(`Your role in this workspace (${membership.role}) cannot do that`);
  }
}

/** Loads a task and proves the actor may touch it. Every task route starts here. */
async function loadTaskFor(
  id: string,
  actor: AuthUser,
  allowed: readonly WorkspaceRole[],
): Promise<Task> {
  const task = await tasksRepository.findById(id);

  if (!task) {
    throw new NotFoundError('Task');
  }

  try {
    await requireProjectAccess(task.projectId, actor, allowed);
  } catch (err) {
    // The project check reports "Project not found" for an outsider; from the task routes the
    // honest equivalent is "Task not found". A 403 is left alone — it means they are a member.
    if (err instanceof NotFoundError) {
      throw new NotFoundError('Task');
    }
    throw err;
  }

  return task;
}

export async function listTasks(
  projectId: string,
  actor: AuthUser,
  query: ListTasksQuery,
): Promise<Paginated<Task>> {
  await requireProjectAccess(projectId, actor, READ_ROLES);

  // `me` saves a client from having to know its own uuid to ask the most common question there is.
  const assigneeId = query.assigneeId === 'me' ? actor.id : query.assigneeId;
  const filters = { projectId, status: query.status, assigneeId, q: query.q };

  const [data, total] = await Promise.all([
    tasksRepository.findAll({ ...filters, page: query.page, limit: query.limit, sort: query.sort }),
    tasksRepository.count(filters),
  ]);

  return paginated(data, { page: query.page, limit: query.limit, total });
}

export async function createTask(
  projectId: string,
  actor: AuthUser,
  input: CreateTaskInput,
): Promise<Task> {
  await requireProjectAccess(projectId, actor, WRITE_ROLES);

  if (input.assigneeId) {
    // Without this, `assigneeId` is a way to attach any user in the system to your task — and to
    // discover which uuids are real by seeing which ones are accepted.
    const assignable = await tasksRepository.isWorkspaceMemberOfProject(
      projectId,
      input.assigneeId,
    );
    if (!assignable) {
      throw new BadRequestError('Assignee must be a member of this workspace');
    }
  }

  // The transaction is opened *here*, in the service, because this is the layer that knows the
  // number allocation and the insert are one unit of work. The repository just runs statements on
  // whatever it is handed.
  return withTransaction((tx) =>
    tasksRepository.insertWithNextNumber({ ...input, projectId, createdBy: actor.id }, tx),
  );
}

export async function getTask(id: string, actor: AuthUser): Promise<Task> {
  return loadTaskFor(id, actor, READ_ROLES);
}

export async function updateTask(
  id: string,
  actor: AuthUser,
  input: UpdateTaskInput,
): Promise<Task> {
  const existing = await loadTaskFor(id, actor, WRITE_ROLES);

  if (input.assigneeId) {
    const assignable = await tasksRepository.isWorkspaceMemberOfProject(
      existing.projectId,
      input.assigneeId,
    );
    if (!assignable) {
      throw new BadRequestError('Assignee must be a member of this workspace');
    }
  }

  const task = await tasksRepository.update(id, input);

  if (!task) {
    throw new NotFoundError('Task');
  }

  return task;
}

export async function deleteTask(id: string, actor: AuthUser): Promise<void> {
  await loadTaskFor(id, actor, WRITE_ROLES);

  // Deleting a task cascades to its comments (ADR-008) — other people's writing, gone with one
  // statement. That is why this needs a write role and not merely membership.
  const deleted = await tasksRepository.deleteById(id);

  if (!deleted) {
    throw new NotFoundError('Task');
  }
}

export async function listComments(
  taskId: string,
  actor: AuthUser,
  query: ListCommentsQuery,
): Promise<Paginated<Comment>> {
  await loadTaskFor(taskId, actor, READ_ROLES);

  const [data, total] = await Promise.all([
    commentsRepository.findAllForTask(taskId, query),
    commentsRepository.countForTask(taskId),
  ]);

  return paginated(data, { page: query.page, limit: query.limit, total });
}

export async function createComment(
  taskId: string,
  actor: AuthUser,
  input: CreateCommentInput,
): Promise<Comment> {
  // Commenting is a write, so a viewer cannot do it. Whether that is the right product call is
  // arguable — but it should be a decision, not an accident of which role list was nearest.
  await loadTaskFor(taskId, actor, WRITE_ROLES);

  return commentsRepository.insert({ ...input, taskId, authorId: actor.id });
}
