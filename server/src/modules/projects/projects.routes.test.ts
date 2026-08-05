import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import {
  addMember,
  authHeaderFor,
  createWorkspace,
  registerUser,
  type TestUser,
} from '../../../test/factories.js';

/**
 * Route tests hit a real Postgres. Nothing below the HTTP boundary is mocked, because the bugs
 * worth catching here — a missing column, a constraint, a cascade — are exactly what a mock invents
 * away (ADR-005).
 *
 * Every request carries a real token from a real registration. The access-control block at the
 * bottom is the one worth reading twice: it is what stops a guessed uuid from being enough.
 */

const UUID_NOT_IN_DB = '00000000-0000-4000-8000-000000000000';

let owner: TestUser;
let workspaceId: string;
let auth: string;

beforeEach(async () => {
  // The global setup truncates every table before each test, so fixtures are rebuilt here rather
  // than shared in a `beforeAll` — shared mutable fixtures are how tests become order-dependent.
  owner = await registerUser();
  workspaceId = await createWorkspace(owner);
  auth = authHeaderFor(owner);
});

function createProject(body: Record<string, unknown>, token = auth) {
  return request(app)
    .post(`/api/v1/workspaces/${workspaceId}/projects`)
    .set('authorization', token)
    .send(body);
}

function listProjects(query = '', token = auth) {
  return request(app)
    .get(`/api/v1/workspaces/${workspaceId}/projects${query}`)
    .set('authorization', token);
}

describe('POST /api/v1/workspaces/:workspaceId/projects', () => {
  it('creates a project and points at it with Location', async () => {
    const res = await createProject({
      key: 'API',
      name: 'Platform API',
      description: 'The backend.',
    }).expect(201);

    expect(res.body).toMatchObject({
      workspaceId,
      key: 'API',
      name: 'Platform API',
      description: 'The backend.',
      archivedAt: null,
    });
    expect(res.headers.location).toBe(`/api/v1/projects/${res.body.id}`);
    // camelCase out, snake_case in the database. The mapper is the only thing that knows both.
    expect(res.body.workspace_id).toBeUndefined();
    expect(res.body.createdAt).toBeTypeOf('string');
  });

  it('rejects a lowercase key with a field-level 400', async () => {
    const res = await createProject({ key: 'api', name: 'Platform API' }).expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toContainEqual(expect.objectContaining({ path: 'key' }));
  });

  it('rejects an unknown field rather than silently dropping it', async () => {
    // `.strict()` earning its place: without it this would be a 201 and `workspaceId` would be
    // quietly ignored, which is the shape mass-assignment bugs arrive in.
    const res = await createProject({
      key: 'API',
      name: 'Platform API',
      workspaceId: UUID_NOT_IN_DB,
    }).expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('404s for a workspace that does not exist', async () => {
    const res = await request(app)
      .post(`/api/v1/workspaces/${UUID_NOT_IN_DB}/projects`)
      .set('authorization', auth)
      .send({ key: 'API', name: 'Platform API' })
      .expect(404);

    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('400s when the workspace id is not a uuid', async () => {
    await request(app)
      .post('/api/v1/workspaces/not-a-uuid/projects')
      .set('authorization', auth)
      .send({})
      .expect(400);
  });

  it('409s on a duplicate key in the same workspace', async () => {
    await createProject({ key: 'API', name: 'Platform API' }).expect(201);

    const res = await createProject({ key: 'API', name: 'Platform API' }).expect(409);

    expect(res.body.error.code).toBe('PROJECT_KEY_TAKEN');
  });

  it('allows the same key in a different workspace', async () => {
    const other = await createWorkspace(owner);

    await createProject({ key: 'API', name: 'Platform API' }).expect(201);
    await request(app)
      .post(`/api/v1/workspaces/${other}/projects`)
      .set('authorization', auth)
      .send({ key: 'API', name: 'Platform API' })
      .expect(201);
  });
});

describe('GET /api/v1/workspaces/:workspaceId/projects', () => {
  beforeEach(async () => {
    for (const [key, name] of [
      ['API', 'Platform API'],
      ['WEB', 'Web client'],
      ['OPS', 'Operations'],
    ]) {
      await createProject({ key, name }).expect(201);
    }
  });

  it('returns the collection envelope with pagination', async () => {
    const res = await listProjects().expect(200);

    expect(res.body.data).toHaveLength(3);
    expect(res.body.pagination).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });
  });

  it('paginates, and reports a total larger than the page', async () => {
    const res = await listProjects('?page=2&limit=2').expect(200);

    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
  });

  it('caps limit so a client cannot ask for everything', async () => {
    await listProjects('?limit=101').expect(400);
  });

  it('rejects a sort key outside the allowlist', async () => {
    // The allowlist is the only defence for ORDER BY — an identifier cannot be a bound parameter.
    const res = await listProjects('?sort=name;drop table projects').expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('sorts by the requested column', async () => {
    const res = await listProjects('?sort=key:asc').expect(200);

    expect(res.body.data.map((p: { key: string }) => p.key)).toEqual(['API', 'OPS', 'WEB']);
  });

  it('filters by a search term', async () => {
    const res = await listProjects('?q=web').expect(200);

    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination.total).toBe(1);
  });

  it('treats ?archived=false as false, not as a truthy string', async () => {
    const all = await listProjects().expect(200);
    const target = all.body.data[0].id;
    await request(app)
      .patch(`/api/v1/projects/${target}`)
      .set('authorization', auth)
      .send({ archived: true })
      .expect(200);

    const active = await listProjects('?archived=false').expect(200);
    const archived = await listProjects('?archived=true').expect(200);

    expect(active.body.pagination.total).toBe(2);
    expect(archived.body.pagination.total).toBe(1);
  });

  it('404s for a workspace that does not exist, rather than returning an empty page', async () => {
    const res = await request(app)
      .get(`/api/v1/workspaces/${UUID_NOT_IN_DB}/projects`)
      .set('authorization', auth)
      .expect(404);

    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('GET /api/v1/projects/:id', () => {
  it('returns the project', async () => {
    const created = await createProject({ key: 'API', name: 'Platform API' }).expect(201);

    const res = await request(app)
      .get(`/api/v1/projects/${created.body.id}`)
      .set('authorization', auth)
      .expect(200);

    expect(res.body.id).toBe(created.body.id);
  });

  it('404s for an unknown id', async () => {
    await request(app)
      .get(`/api/v1/projects/${UUID_NOT_IN_DB}`)
      .set('authorization', auth)
      .expect(404);
  });

  it('400s for an id that is not a uuid', async () => {
    await request(app).get('/api/v1/projects/nope').set('authorization', auth).expect(400);
  });
});

describe('PATCH /api/v1/projects/:id', () => {
  let projectId: string;

  beforeEach(async () => {
    const created = await createProject({
      key: 'API',
      name: 'Platform API',
      description: 'Original.',
    }).expect(201);
    projectId = created.body.id;
  });

  function patch(body: Record<string, unknown>, token = auth) {
    return request(app)
      .patch(`/api/v1/projects/${projectId}`)
      .set('authorization', token)
      .send(body);
  }

  it('updates only the fields provided', async () => {
    const res = await patch({ name: 'Renamed' }).expect(200);

    expect(res.body.name).toBe('Renamed');
    expect(res.body.description).toBe('Original.');
  });

  it('clears a description with an explicit null', async () => {
    // `undefined` means "not mentioned", `null` means "clear it". A truthiness check in the
    // repository would collapse those two into one and make clearing impossible.
    const res = await patch({ description: null }).expect(200);

    expect(res.body.description).toBeNull();
  });

  it('archives and unarchives, and keeps the first archive time', async () => {
    const archived = await patch({ archived: true }).expect(200);
    expect(archived.body.archivedAt).toBeTypeOf('string');

    const again = await patch({ archived: true }).expect(200);
    expect(again.body.archivedAt).toBe(archived.body.archivedAt);

    const active = await patch({ archived: false }).expect(200);
    expect(active.body.archivedAt).toBeNull();
  });

  it('moves updated_at forward without touching created_at', async () => {
    const before = await request(app)
      .get(`/api/v1/projects/${projectId}`)
      .set('authorization', auth)
      .expect(200);

    const after = await patch({ name: 'Renamed' }).expect(200);

    // The trigger from migration 0002, visible through the API.
    expect(new Date(after.body.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(before.body.updatedAt).getTime(),
    );
    expect(after.body.createdAt).toBe(before.body.createdAt);
  });

  it('400s on an empty body', async () => {
    await patch({}).expect(400);
  });

  it('400s when trying to change the immutable key', async () => {
    await patch({ key: 'NEW' }).expect(400);
  });

  it('404s for an unknown id', async () => {
    await request(app)
      .patch(`/api/v1/projects/${UUID_NOT_IN_DB}`)
      .set('authorization', auth)
      .send({ name: 'Renamed' })
      .expect(404);
  });
});

describe('DELETE /api/v1/projects/:id', () => {
  it('deletes once, then 404s', async () => {
    const created = await createProject({ key: 'API', name: 'Platform API' }).expect(201);

    const res = await request(app)
      .delete(`/api/v1/projects/${created.body.id}`)
      .set('authorization', auth)
      .expect(204);
    expect(res.body).toEqual({});

    await request(app)
      .delete(`/api/v1/projects/${created.body.id}`)
      .set('authorization', auth)
      .expect(404);
  });

  it('404s for an unknown id', async () => {
    await request(app)
      .delete(`/api/v1/projects/${UUID_NOT_IN_DB}`)
      .set('authorization', auth)
      .expect(404);
  });
});

/**
 * The block that matters. Every one of these would be a real vulnerability if it failed, and each
 * targets a different mistake: forgetting the token, forgetting the ownership check on one route
 * out of five, or answering 403 where 404 is required.
 */
describe('access control', () => {
  it('401s every route without a token', async () => {
    const created = await createProject({ key: 'API', name: 'Platform API' }).expect(201);
    const id: string = created.body.id;

    await request(app).get(`/api/v1/workspaces/${workspaceId}/projects`).expect(401);
    await request(app).post(`/api/v1/workspaces/${workspaceId}/projects`).send({}).expect(401);
    await request(app).get(`/api/v1/projects/${id}`).expect(401);
    await request(app).patch(`/api/v1/projects/${id}`).send({ name: 'x' }).expect(401);
    await request(app).delete(`/api/v1/projects/${id}`).expect(401);
  });

  it('401s a malformed or forged token', async () => {
    const res = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/projects`)
      .set('authorization', 'Bearer not-a-real-token')
      .expect(401);

    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it("hides another user's project as 404, not 403", async () => {
    const created = await createProject({ key: 'API', name: 'Platform API' }).expect(201);
    const outsider = await registerUser();
    const outsiderAuth = authHeaderFor(outsider);

    // A 403 here would confirm the id is real, which is all an attacker enumerating uuids needs.
    await request(app)
      .get(`/api/v1/projects/${created.body.id}`)
      .set('authorization', outsiderAuth)
      .expect(404);
    await request(app)
      .patch(`/api/v1/projects/${created.body.id}`)
      .set('authorization', outsiderAuth)
      .send({ name: 'Hijacked' })
      .expect(404);
    await request(app)
      .delete(`/api/v1/projects/${created.body.id}`)
      .set('authorization', outsiderAuth)
      .expect(404);
  });

  it('hides a whole workspace from a non-member', async () => {
    const outsider = await registerUser();

    await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/projects`)
      .set('authorization', authHeaderFor(outsider))
      .expect(404);
  });

  it('lets a viewer read but not write', async () => {
    const created = await createProject({ key: 'API', name: 'Platform API' }).expect(201);
    const viewer = await registerUser();
    await addMember(workspaceId, viewer, 'viewer');
    const viewerAuth = authHeaderFor(viewer);

    // 403, not 404: a member already knows the workspace exists, so there is nothing left to hide.
    await request(app)
      .get(`/api/v1/projects/${created.body.id}`)
      .set('authorization', viewerAuth)
      .expect(200);
    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/projects`)
      .set('authorization', viewerAuth)
      .send({ key: 'NEW', name: 'Nope' })
      .expect(403);
    await request(app)
      .patch(`/api/v1/projects/${created.body.id}`)
      .set('authorization', viewerAuth)
      .send({ name: 'Nope' })
      .expect(403);
    await request(app)
      .delete(`/api/v1/projects/${created.body.id}`)
      .set('authorization', viewerAuth)
      .expect(403);
  });

  it('lets an ordinary member write', async () => {
    const member = await registerUser();
    await addMember(workspaceId, member, 'member');

    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/projects`)
      .set('authorization', authHeaderFor(member))
      .send({ key: 'MEM', name: 'Member project' })
      .expect(201);
  });
});
