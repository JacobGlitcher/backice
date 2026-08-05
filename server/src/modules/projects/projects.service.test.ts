import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { AuthUser } from '../../shared/types.js';
import * as workspacesService from '../workspaces/workspaces.service.js';
import * as projectsRepository from './projects.repository.js';
import * as projectsService from './projects.service.js';
import type { Project } from './projects.types.js';

/**
 * Unit tests: the repository and the workspaces service are mocked, so these run in milliseconds
 * and never touch Postgres.
 *
 * This is the payoff of the layering. The service takes plain arguments and returns plain values —
 * no `req`, no `res` — so testing "what happens when the insert hits a unique violation" needs no
 * HTTP, no database, and no way to accidentally depend on either.
 *
 * The rule from docs/TESTING.md still holds: *service* tests may mock the repository, *route* tests
 * may not. A mocked repository cannot tell you the column exists.
 */
vi.mock('./projects.repository.js', () => ({
  findAll: vi.fn(),
  count: vi.fn(),
  findById: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  deleteById: vi.fn(),
}));

vi.mock('../workspaces/workspaces.service.js', async (importOriginal) => {
  // The real module is loaded for its exported role constants, and only the two functions that
  // reach the database are replaced. Redefining WRITE_ROLES here would let the test keep passing
  // after someone changed the real one.
  const actual = await importOriginal<typeof workspacesService>();
  return { ...actual, findMembership: vi.fn(), requireMembership: vi.fn() };
});

const WORKSPACE_ID = '11111111-1111-4111-8111-000000000001';
const PROJECT_ID = '22222222-2222-4222-8222-000000000001';
const actor: AuthUser = { id: '33333333-3333-4333-8333-000000000001', role: 'user' };

const project: Project = {
  id: PROJECT_ID,
  workspaceId: WORKSPACE_ID,
  key: 'API',
  name: 'Platform API',
  description: null,
  archivedAt: null,
  createdAt: '2026-08-05T10:00:00.000Z',
  updatedAt: '2026-08-05T10:00:00.000Z',
};

/** What `pg` throws when a unique index rejects a write. */
function uniqueViolation(constraint: string): Error & { code: string; constraint: string } {
  return Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    constraint,
  });
}

function memberWithRole(role: 'owner' | 'admin' | 'member' | 'viewer') {
  return { workspaceId: WORKSPACE_ID, userId: actor.id, role };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(workspacesService.requireMembership).mockResolvedValue(memberWithRole('member'));
  vi.mocked(workspacesService.findMembership).mockResolvedValue(memberWithRole('member'));
});

describe('listProjects', () => {
  it('derives totalPages from the count query, rounding up', async () => {
    vi.mocked(projectsRepository.findAll).mockResolvedValue([project]);
    vi.mocked(projectsRepository.count).mockResolvedValue(21);

    const result = await projectsService.listProjects(WORKSPACE_ID, actor, {
      page: 1,
      limit: 20,
      sort: 'createdAt:desc',
    });

    expect(result.pagination).toEqual({ page: 1, limit: 20, total: 21, totalPages: 2 });
  });

  it('passes the same filters to both queries so the total cannot disagree with the rows', async () => {
    vi.mocked(projectsRepository.findAll).mockResolvedValue([]);
    vi.mocked(projectsRepository.count).mockResolvedValue(0);

    await projectsService.listProjects(WORKSPACE_ID, actor, {
      page: 1,
      limit: 20,
      sort: 'createdAt:desc',
      q: 'web',
      archived: false,
    });

    const filters = { workspaceId: WORKSPACE_ID, q: 'web', archived: false };
    expect(projectsRepository.findAll).toHaveBeenCalledWith(expect.objectContaining(filters));
    expect(projectsRepository.count).toHaveBeenCalledWith(filters);
  });

  it('reports totalPages as 1 when there is nothing to page through', async () => {
    vi.mocked(projectsRepository.findAll).mockResolvedValue([]);
    vi.mocked(projectsRepository.count).mockResolvedValue(0);

    const result = await projectsService.listProjects(WORKSPACE_ID, actor, {
      page: 1,
      limit: 20,
      sort: 'createdAt:desc',
    });

    // 0/20 rounds up to 0, and "page 1 of 0" is nonsense for a client rendering a pager.
    expect(result.pagination.totalPages).toBe(1);
  });

  it('checks membership before running any query', async () => {
    vi.mocked(workspacesService.requireMembership).mockRejectedValue(
      new NotFoundError('Workspace'),
    );

    await expect(
      projectsService.listProjects(WORKSPACE_ID, actor, {
        page: 1,
        limit: 20,
        sort: 'createdAt:desc',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(projectsRepository.findAll).not.toHaveBeenCalled();
  });
});

describe('createProject', () => {
  it('translates a unique violation into a 409 with a stable code', async () => {
    vi.mocked(projectsRepository.insert).mockRejectedValue(
      uniqueViolation('projects_workspace_id_key_key'),
    );

    await expect(
      projectsService.createProject(WORKSPACE_ID, actor, { key: 'API', name: 'Platform API' }),
    ).rejects.toMatchObject({ status: 409, code: 'PROJECT_KEY_TAKEN' });
  });

  it('does not swallow a violation of some other constraint', async () => {
    // Naming the constraint is what keeps this honest: a different unique index must not be
    // reported as "that project key is taken".
    vi.mocked(projectsRepository.insert).mockRejectedValue(uniqueViolation('some_other_key'));

    await expect(
      projectsService.createProject(WORKSPACE_ID, actor, { key: 'API', name: 'Platform API' }),
    ).rejects.not.toBeInstanceOf(ConflictError);
  });

  it('requires a write role, not merely membership', async () => {
    vi.mocked(workspacesService.requireMembership).mockRejectedValue(new ForbiddenError());

    await expect(
      projectsService.createProject(WORKSPACE_ID, actor, { key: 'API', name: 'Platform API' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(projectsRepository.insert).not.toHaveBeenCalled();
  });

  it('asks for WRITE_ROLES rather than any membership', async () => {
    vi.mocked(projectsRepository.insert).mockResolvedValue(project);

    await projectsService.createProject(WORKSPACE_ID, actor, { key: 'API', name: 'Platform API' });

    expect(workspacesService.requireMembership).toHaveBeenCalledWith(
      WORKSPACE_ID,
      actor.id,
      workspacesService.WRITE_ROLES,
    );
  });
});

describe('access control on a single project', () => {
  it('hides a project in a workspace the actor is not in, as 404 rather than 403', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(project);
    vi.mocked(workspacesService.findMembership).mockResolvedValue(null);

    // 403 would confirm the id exists, which is all an attacker enumerating uuids needs.
    await expect(projectsService.getProject(PROJECT_ID, actor)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('answers 403 for a member whose role is too low, because they already know it exists', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(project);
    vi.mocked(workspacesService.findMembership).mockResolvedValue(memberWithRole('viewer'));

    await expect(
      projectsService.updateProject(PROJECT_ID, actor, { name: 'Renamed' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(projectsRepository.update).not.toHaveBeenCalled();
  });

  it('lets a viewer read', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(project);
    vi.mocked(workspacesService.findMembership).mockResolvedValue(memberWithRole('viewer'));

    await expect(projectsService.getProject(PROJECT_ID, actor)).resolves.toEqual(project);
  });

  it('refuses a delete by a viewer before touching the database', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(project);
    vi.mocked(workspacesService.findMembership).mockResolvedValue(memberWithRole('viewer'));

    await expect(projectsService.deleteProject(PROJECT_ID, actor)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(projectsRepository.deleteById).not.toHaveBeenCalled();
  });
});

describe('getProject / updateProject / deleteProject', () => {
  it('turns a null lookup into a NotFoundError', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(null);

    await expect(projectsService.getProject(PROJECT_ID, actor)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('turns an update that matched no row into a NotFoundError', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(project);
    vi.mocked(projectsRepository.update).mockResolvedValue(null);

    await expect(
      projectsService.updateProject(PROJECT_ID, actor, { name: 'Renamed' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('turns a delete that removed nothing into a NotFoundError', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(project);
    vi.mocked(projectsRepository.deleteById).mockResolvedValue(false);

    await expect(projectsService.deleteProject(PROJECT_ID, actor)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('resolves quietly when a row was actually deleted', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(project);
    vi.mocked(projectsRepository.deleteById).mockResolvedValue(true);

    await expect(projectsService.deleteProject(PROJECT_ID, actor)).resolves.toBeUndefined();
  });
});
