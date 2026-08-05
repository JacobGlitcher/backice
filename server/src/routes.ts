import { Router } from 'express';
import { authRouter } from './modules/auth/auth.routes.js';
import { projectsRouter, workspaceProjectsRouter } from './modules/projects/projects.routes.js';
import { projectTasksRouter, tasksRouter } from './modules/tasks/tasks.routes.js';

/**
 * Every module router mounts here, and this router mounts once at `/api/v1` in app.ts.
 * Versioning at the root means a future v2 is an additional mount, not a rewrite.
 */
export const apiRouter = Router();

// Public by design — these are how you *get* a token. `/auth/me` is the exception and guards itself.
apiRouter.use('/auth', authRouter);

apiRouter.use('/projects', projectsRouter);

// A collection nested under its parent. The `:workspaceId` segment lives in the mount path and
// reaches the nested router only because it was created with `mergeParams: true`.
apiRouter.use('/workspaces/:workspaceId/projects', workspaceProjectsRouter);

apiRouter.use('/tasks', tasksRouter);
apiRouter.use('/projects/:projectId/tasks', projectTasksRouter);
