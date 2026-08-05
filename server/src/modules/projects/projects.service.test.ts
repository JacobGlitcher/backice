import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError } from '../../shared/errors.js';
import * as workspacesService from '../workspaces/workspaces.service.js';
import * as projectsRepository from './projects.repository.js';
import * as projectsService from './projects.service.js';
import type { Project } from './projects.types.js';

/**
 * Unit tests: the repository is mocked, so these run in milliseconds and never touch Postgres.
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

vi.mock('../workspaces/workspaces.service.js', () => ({
  getWorkspaceOrThrow: vi.fn(),
}));

const WORKSPACE_ID = '11111111-1111-4111-8111-000000000001';
const PROJECT_ID = '22222222-2222-4222-8222-000000000001';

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

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(workspacesService.getWorkspaceOrThrow).mockResolvedValue({
    id: WORKSPACE_ID,
    slug: 'acme',
    name: 'Acme',
    ownerId: 'owner',
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  });
});

describe('listProjects', () => {
  it('derives totalPages from the count query, rounding up', async () => {
    vi.mocked(projectsRepository.findAll).mockResolvedValue([project]);
    vi.mocked(projectsRepository.count).mockResolvedValue(21);

    const result = await projectsService.listProjects(WORKSPACE_ID, {
      page: 1,
      limit: 20,
      sort: 'createdAt:desc',
    });

    expect(result.pagination).toEqual({ page: 1, limit: 20, total: 21, totalPages: 2 });
  });

  it('passes the same filters to both queries so the total cannot disagree with the rows', async () => {
    vi.mocked(projectsRepository.findAll).mockResolvedValue([]);
    vi.mocked(projectsRepository.count).mockResolvedValue(0);

    await projectsService.listProjects(WORKSPACE_ID, {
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

    const result = await projectsService.listProjects(WORKSPACE_ID, {
      page: 1,
      limit: 20,
      sort: 'createdAt:desc',
    });

    // 0/20 rounds up to 0, and "page 1 of 0" is nonsense for a client rendering a pager.
    expect(result.pagination.totalPages).toBe(1);
  });
});

describe('createProject', () => {
  it('translates a unique violation into a 409 with a stable code', async () => {
    vi.mocked(projectsRepository.insert).mockRejectedValue(
      uniqueViolation('projects_workspace_id_key_key'),
    );

    await expect(
      projectsService.createProject(WORKSPACE_ID, { key: 'API', name: 'Platform API' }),
    ).rejects.toMatchObject({ status: 409, code: 'PROJECT_KEY_TAKEN' });
  });

  it('does not swallow a violation of some other constraint', async () => {
    // Naming the constraint is what keeps this honest: a different unique index must not be
    // reported as "that project key is taken".
    vi.mocked(projectsRepository.insert).mockRejectedValue(uniqueViolation('some_other_key'));

    await expect(
      projectsService.createProject(WORKSPACE_ID, { key: 'API', name: 'Platform API' }),
    ).rejects.not.toBeInstanceOf(ConflictError);
  });

  it('refuses before writing when the workspace does not exist', async () => {
    vi.mocked(workspacesService.getWorkspaceOrThrow).mockRejectedValue(
      new NotFoundError('Workspace'),
    );

    await expect(
      projectsService.createProject(WORKSPACE_ID, { key: 'API', name: 'Platform API' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(projectsRepository.insert).not.toHaveBeenCalled();
  });
});

describe('getProject / updateProject / deleteProject', () => {
  it('turns a null lookup into a NotFoundError', async () => {
    vi.mocked(projectsRepository.findById).mockResolvedValue(null);

    await expect(projectsService.getProject(PROJECT_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('turns an update that matched no row into a NotFoundError', async () => {
    vi.mocked(projectsRepository.update).mockResolvedValue(null);

    await expect(
      projectsService.updateProject(PROJECT_ID, { name: 'Renamed' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('turns a delete that removed nothing into a NotFoundError', async () => {
    vi.mocked(projectsRepository.deleteById).mockResolvedValue(false);

    await expect(projectsService.deleteProject(PROJECT_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('resolves quietly when a row was actually deleted', async () => {
    vi.mocked(projectsRepository.deleteById).mockResolvedValue(true);

    await expect(projectsService.deleteProject(PROJECT_ID)).resolves.toBeUndefined();
  });
});
