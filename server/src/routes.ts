import { Router } from 'express';
import { projectsRouter, workspaceProjectsRouter } from './modules/projects/projects.routes.js';

/**
 * Every module router mounts here, and this router mounts once at `/api/v1` in app.ts.
 * Versioning at the root means a future v2 is an additional mount, not a rewrite.
 */
export const apiRouter = Router();

apiRouter.use('/projects', projectsRouter);

// A collection nested under its parent. The `:workspaceId` segment lives in the mount path and
// reaches the nested router only because it was created with `mergeParams: true`.
apiRouter.use('/workspaces/:workspaceId/projects', workspaceProjectsRouter);
