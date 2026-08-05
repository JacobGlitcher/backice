import { Router } from 'express';

/**
 * Every module router mounts here, and this router mounts once at `/api/v1` in app.ts.
 * Versioning at the root means a future v2 is an additional mount, not a rewrite.
 */
export const apiRouter = Router();

// Modules are added here as they are built:
//   apiRouter.use('/users', usersRouter);
//   apiRouter.use('/projects', projectsRouter);
