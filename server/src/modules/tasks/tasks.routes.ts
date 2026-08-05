import { Router } from 'express';
import type { Request, Response } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { requireUser } from '../../shared/types.js';
import * as tasksService from './tasks.service.js';
import {
  createCommentSchema,
  createTaskSchema,
  listCommentsQuery,
  listTasksQuery,
  projectScopeParams,
  taskIdParams,
  updateTaskSchema,
  type CreateCommentInput,
  type CreateTaskInput,
  type ListCommentsQuery,
  type ListTasksQuery,
  type UpdateTaskInput,
} from './tasks.schemas.js';

/** Mounted at `/api/v1/projects/:projectId/tasks`. */
export const projectTasksRouter = Router({ mergeParams: true });

/** Mounted at `/api/v1/tasks`. Comments hang off the task, since they never exist without one. */
export const tasksRouter = Router();

projectTasksRouter.use(authenticate);
tasksRouter.use(authenticate);

projectTasksRouter.get<{ projectId: string }, unknown, unknown, ListTasksQuery>(
  '/',
  validate({ params: projectScopeParams, query: listTasksQuery }),
  async (req, res) => {
    res.json(await tasksService.listTasks(req.params.projectId, requireUser(req), req.query));
  },
);

projectTasksRouter.post(
  '/',
  validate({ params: projectScopeParams, body: createTaskSchema }),
  async (req: Request<{ projectId: string }, unknown, CreateTaskInput>, res: Response) => {
    const task = await tasksService.createTask(req.params.projectId, requireUser(req), req.body);
    res.status(201).location(`/api/v1/tasks/${task.id}`).json(task);
  },
);

tasksRouter.get(
  '/:id',
  validate({ params: taskIdParams }),
  async (req: Request<{ id: string }>, res: Response) => {
    res.json(await tasksService.getTask(req.params.id, requireUser(req)));
  },
);

tasksRouter.patch(
  '/:id',
  validate({ params: taskIdParams, body: updateTaskSchema }),
  async (req: Request<{ id: string }, unknown, UpdateTaskInput>, res: Response) => {
    res.json(await tasksService.updateTask(req.params.id, requireUser(req), req.body));
  },
);

tasksRouter.delete(
  '/:id',
  validate({ params: taskIdParams }),
  async (req: Request<{ id: string }>, res: Response) => {
    await tasksService.deleteTask(req.params.id, requireUser(req));
    res.status(204).end();
  },
);

tasksRouter.get<{ id: string }, unknown, unknown, ListCommentsQuery>(
  '/:id/comments',
  validate({ params: taskIdParams, query: listCommentsQuery }),
  async (req, res) => {
    res.json(await tasksService.listComments(req.params.id, requireUser(req), req.query));
  },
);

tasksRouter.post(
  '/:id/comments',
  validate({ params: taskIdParams, body: createCommentSchema }),
  async (req: Request<{ id: string }, unknown, CreateCommentInput>, res: Response) => {
    const comment = await tasksService.createComment(req.params.id, requireUser(req), req.body);
    res.status(201).json(comment);
  },
);
