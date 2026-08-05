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

const UUID_NOT_IN_DB = '00000000-0000-4000-8000-000000000000';

let owner: TestUser;
let auth: string;
let workspaceId: string;
let projectId: string;

beforeEach(async () => {
  owner = await registerUser();
  auth = authHeaderFor(owner);
  workspaceId = await createWorkspace(owner);

  const project = await request(app)
    .post(`/api/v1/workspaces/${workspaceId}/projects`)
    .set('authorization', auth)
    .send({ key: 'API', name: 'Platform API' })
    .expect(201);
  projectId = project.body.id;
});

function createTask(body: Record<string, unknown>, token = auth) {
  return request(app)
    .post(`/api/v1/projects/${projectId}/tasks`)
    .set('authorization', token)
    .send(body);
}

function listTasks(query = '', token = auth) {
  return request(app)
    .get(`/api/v1/projects/${projectId}/tasks${query}`)
    .set('authorization', token);
}

describe('POST /api/v1/projects/:projectId/tasks', () => {
  it('allocates per-project numbers in sequence', async () => {
    const first = await createTask({ title: 'First' }).expect(201);
    const second = await createTask({ title: 'Second' }).expect(201);

    expect(first.body.number).toBe(1);
    expect(first.body.reference).toBe('API-1');
    expect(second.body.reference).toBe('API-2');
    expect(second.headers.location).toBe(`/api/v1/tasks/${second.body.id}`);
  });

  it('numbers each project independently', async () => {
    await createTask({ title: 'First' }).expect(201);

    const other = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/projects`)
      .set('authorization', auth)
      .send({ key: 'WEB', name: 'Web' })
      .expect(201);

    const otherTask = await request(app)
      .post(`/api/v1/projects/${other.body.id}/tasks`)
      .set('authorization', auth)
      .send({ title: 'Elsewhere' })
      .expect(201);

    // Not 2 — the sequence is scoped by the unique (project_id, number) constraint.
    expect(otherTask.body.reference).toBe('WEB-1');
  });

  it('defaults status and priority in the database, not the client', async () => {
    const res = await createTask({ title: 'First' }).expect(201);

    expect(res.body).toMatchObject({ status: 'todo', priority: 'medium', assigneeId: null });
    expect(res.body.createdBy).toBe(owner.id);
  });

  it('400s an unknown status', async () => {
    await createTask({ title: 'x', status: 'almost_done' }).expect(400);
  });

  it('400s an attempt to set the number or the author', async () => {
    // Both are facts about what happened, not preferences a client may express.
    await createTask({ title: 'x', number: 99 }).expect(400);
    await createTask({ title: 'x', createdBy: UUID_NOT_IN_DB }).expect(400);
  });

  it('refuses an assignee who is not in the workspace', async () => {
    const outsider = await registerUser();

    const res = await createTask({ title: 'x', assigneeId: outsider.id }).expect(400);

    // Without this check, assigneeId is both a way to attach a stranger to your task and a way to
    // learn which uuids are real.
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('accepts an assignee who is a member', async () => {
    const member = await registerUser();
    await addMember(workspaceId, member, 'member');

    const res = await createTask({ title: 'x', assigneeId: member.id }).expect(201);

    expect(res.body.assigneeId).toBe(member.id);
  });
});

describe('GET /api/v1/projects/:projectId/tasks', () => {
  beforeEach(async () => {
    await createTask({ title: 'Write the schema', status: 'done' }).expect(201);
    await createTask({ title: 'Write the routes', status: 'todo' }).expect(201);
    await createTask({ title: 'Something else', status: 'todo', assigneeId: owner.id }).expect(201);
  });

  it('includes a comment count without a query per task', async () => {
    const tasks = await listTasks('?sort=number:asc').expect(200);
    const target = tasks.body.data[0].id;

    await request(app)
      .post(`/api/v1/tasks/${target}/comments`)
      .set('authorization', auth)
      .send({ body: 'first' })
      .expect(201);

    const after = await listTasks('?sort=number:asc').expect(200);

    expect(after.body.data[0].commentCount).toBe(1);
    // The task with no comments is still listed, as 0 — an inner join would have dropped it.
    expect(after.body.data[1].commentCount).toBe(0);
  });

  it('filters by status', async () => {
    const res = await listTasks('?status=todo').expect(200);

    expect(res.body.pagination.total).toBe(2);
  });

  it('resolves assigneeId=me to the caller', async () => {
    const res = await listTasks('?assigneeId=me').expect(200);

    expect(res.body.pagination.total).toBe(1);
    expect(res.body.data[0].assigneeId).toBe(owner.id);
  });

  it('finds unassigned work with assigneeId=none', async () => {
    const res = await listTasks('?assigneeId=none').expect(200);

    expect(res.body.pagination.total).toBe(2);
  });

  it('rejects a sort outside the allowlist', async () => {
    await listTasks('?sort=title:asc').expect(400);
  });

  it('paginates', async () => {
    const res = await listTasks('?limit=2&sort=number:asc').expect(200);

    expect(res.body.data).toHaveLength(2);
    expect(res.body.pagination).toMatchObject({ total: 3, totalPages: 2 });
  });
});

describe('PATCH and DELETE /api/v1/tasks/:id', () => {
  let taskId: string;

  beforeEach(async () => {
    const created = await createTask({ title: 'First' }).expect(201);
    taskId = created.body.id;
  });

  it('updates status without touching anything else', async () => {
    const res = await request(app)
      .patch(`/api/v1/tasks/${taskId}`)
      .set('authorization', auth)
      .send({ status: 'in_progress' })
      .expect(200);

    expect(res.body).toMatchObject({ status: 'in_progress', title: 'First', number: 1 });
  });

  it('clears an assignee with an explicit null', async () => {
    const member = await registerUser();
    await addMember(workspaceId, member, 'member');
    await request(app)
      .patch(`/api/v1/tasks/${taskId}`)
      .set('authorization', auth)
      .send({ assigneeId: member.id })
      .expect(200);

    const res = await request(app)
      .patch(`/api/v1/tasks/${taskId}`)
      .set('authorization', auth)
      .send({ assigneeId: null })
      .expect(200);

    expect(res.body.assigneeId).toBeNull();
  });

  it('deletes, cascading to comments', async () => {
    await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set('authorization', auth)
      .send({ body: 'hi' })
      .expect(201);

    await request(app).delete(`/api/v1/tasks/${taskId}`).set('authorization', auth).expect(204);
    await request(app).get(`/api/v1/tasks/${taskId}`).set('authorization', auth).expect(404);
  });

  it('404s an unknown task', async () => {
    await request(app)
      .patch(`/api/v1/tasks/${UUID_NOT_IN_DB}`)
      .set('authorization', auth)
      .send({ title: 'x' })
      .expect(404);
  });
});

describe('comments', () => {
  let taskId: string;

  beforeEach(async () => {
    const created = await createTask({ title: 'First' }).expect(201);
    taskId = created.body.id;
  });

  it('creates a comment carrying its author name from a join', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set('authorization', auth)
      .send({ body: 'Looks good' })
      .expect(201);

    expect(res.body).toMatchObject({ body: 'Looks good', authorId: owner.id });
    expect(res.body.authorName).toBeTypeOf('string');
  });

  it('lists oldest first, which is how a thread reads', async () => {
    for (const body of ['one', 'two', 'three']) {
      await request(app)
        .post(`/api/v1/tasks/${taskId}/comments`)
        .set('authorization', auth)
        .send({ body })
        .expect(201);
    }

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/comments`)
      .set('authorization', auth)
      .expect(200);

    expect(res.body.data.map((c: { body: string }) => c.body)).toEqual(['one', 'two', 'three']);
    expect(res.body.pagination.total).toBe(3);
  });

  it('400s an empty body', async () => {
    await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set('authorization', auth)
      .send({ body: '   ' })
      .expect(400);
  });
});

describe('access control', () => {
  let taskId: string;

  beforeEach(async () => {
    const created = await createTask({ title: 'First' }).expect(201);
    taskId = created.body.id;
  });

  it('401s without a token', async () => {
    await request(app).get(`/api/v1/tasks/${taskId}`).expect(401);
    await request(app).get(`/api/v1/projects/${projectId}/tasks`).expect(401);
    await request(app).post(`/api/v1/tasks/${taskId}/comments`).send({ body: 'x' }).expect(401);
  });

  it('hides tasks in another workspace as 404', async () => {
    const outsider = await registerUser();
    const outsiderAuth = authHeaderFor(outsider);

    await request(app)
      .get(`/api/v1/tasks/${taskId}`)
      .set('authorization', outsiderAuth)
      .expect(404);
    await request(app)
      .get(`/api/v1/projects/${projectId}/tasks`)
      .set('authorization', outsiderAuth)
      .expect(404);
    await request(app)
      .delete(`/api/v1/tasks/${taskId}`)
      .set('authorization', outsiderAuth)
      .expect(404);
    await request(app)
      .get(`/api/v1/tasks/${taskId}/comments`)
      .set('authorization', outsiderAuth)
      .expect(404);
  });

  it('lets a viewer read but not write, including comments', async () => {
    const viewer = await registerUser();
    await addMember(workspaceId, viewer, 'viewer');
    const viewerAuth = authHeaderFor(viewer);

    await request(app).get(`/api/v1/tasks/${taskId}`).set('authorization', viewerAuth).expect(200);
    await request(app)
      .get(`/api/v1/tasks/${taskId}/comments`)
      .set('authorization', viewerAuth)
      .expect(200);
    await request(app)
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set('authorization', viewerAuth)
      .send({ title: 'Nope' })
      .expect(403);
    await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set('authorization', viewerAuth)
      .send({ body: 'Nope' })
      .expect(403);
  });
});
