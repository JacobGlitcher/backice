import { Router } from 'express';
import type { Request, Response } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { requireUser } from '../../shared/types.js';
import * as projectsService from './projects.service.js';
import {
  createProjectSchema,
  listProjectsQuery,
  projectIdParams,
  updateProjectSchema,
  workspaceScopeParams,
  type CreateProjectInput,
  type ListProjectsQuery,
  type UpdateProjectInput,
} from './projects.schemas.js';

/**
 * Two routers, because the collection and the item live at different depths.
 *
 * A project only exists inside a workspace, so listing and creating are nested under it. A project
 * *id* is globally unique though, so `/projects/:id` needs no parent in the path — requiring one
 * would let a client pass a workspace the project doesn't belong to and invite a mismatch nobody
 * checks. Fewer ways to express the same request is fewer ways to get it wrong.
 *
 * Handlers stay thin on purpose: validate, call the service, choose a status code. There is no
 * try/catch anywhere below — Express 5 forwards a rejected promise to the error middleware by
 * itself, and a catch that only re-throws is noise.
 *
 * `authenticate` runs on every route via `router.use`, so a new route cannot be added without it —
 * listing it per-route would eventually mean forgetting it on one. Middleware order within a route
 * is `authenticate` → `validate` → handler: identify the caller before spending work on their input.
 * Whether they may touch *this particular* project is a database question, so it is the service's
 * job, not a middleware's.
 */

/** Mounted at `/api/v1/workspaces/:workspaceId/projects`. */
export const workspaceProjectsRouter = Router({
  // LEARNING: without `mergeParams`, a nested router gets its own empty `req.params` and
  // `workspaceId` is silently `undefined` — the parent's params are not inherited by default.
  mergeParams: true,
});

/** Mounted at `/api/v1/projects`. */
export const projectsRouter = Router();

workspaceProjectsRouter.use(authenticate);
projectsRouter.use(authenticate);

// The generics go on the route method, not on the handler's parameter annotation. Express resolves
// `RequestHandler<P, ResBody, ReqBody, ReqQuery>` from the call site, so annotating only the handler
// leaves the router still expecting the default `ParsedQs` and the overload fails to match. Stating
// them here also keeps the `validate` schema and the handler's view of `req.query` in agreement — if
// the schema changes and this doesn't, the service call stops compiling.
workspaceProjectsRouter.get<{ workspaceId: string }, unknown, unknown, ListProjectsQuery>(
  '/',
  validate({ params: workspaceScopeParams, query: listProjectsQuery }),
  async (req, res) => {
    const page = await projectsService.listProjects(
      req.params.workspaceId,
      requireUser(req),
      req.query,
    );
    res.json(page);
  },
);

workspaceProjectsRouter.post(
  '/',
  validate({ params: workspaceScopeParams, body: createProjectSchema }),
  async (req: Request<{ workspaceId: string }, unknown, CreateProjectInput>, res: Response) => {
    const project = await projectsService.createProject(
      req.params.workspaceId,
      requireUser(req),
      req.body,
    );

    // 201 plus `Location`: the client is told where the thing it just made now lives, without
    // having to know how to build the URL itself.
    res.status(201).location(`/api/v1/projects/${project.id}`).json(project);
  },
);

projectsRouter.get(
  '/:id',
  validate({ params: projectIdParams }),
  async (req: Request<{ id: string }>, res: Response) => {
    res.json(await projectsService.getProject(req.params.id, requireUser(req)));
  },
);

projectsRouter.patch(
  '/:id',
  validate({ params: projectIdParams, body: updateProjectSchema }),
  async (req: Request<{ id: string }, unknown, UpdateProjectInput>, res: Response) => {
    res.json(await projectsService.updateProject(req.params.id, requireUser(req), req.body));
  },
);

projectsRouter.delete(
  '/:id',
  validate({ params: projectIdParams }),
  async (req: Request<{ id: string }>, res: Response) => {
    await projectsService.deleteProject(req.params.id, requireUser(req));
    // 204 and no body. Returning the deleted resource invites a client to keep using it.
    res.status(204).end();
  },
);
