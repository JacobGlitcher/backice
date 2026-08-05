import request from 'supertest';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import type { WorkspaceRole } from '../src/modules/workspaces/workspaces.types.js';

/**
 * Fixtures for integration tests.
 *
 * Users are created through the real `POST /auth/register` rather than by inserting a row: that way
 * the password is hashed by the same code the application uses, and every test carries a token that
 * was actually signed rather than one hand-assembled to match whatever `authenticate` happens to
 * expect today. A fixture that bypasses the code under test can keep passing after that code breaks.
 *
 * Workspaces *are* inserted directly, because there is no endpoint that creates one yet.
 */

export interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let sequence = 0;

export async function registerUser(
  overrides: { email?: string; password?: string } = {},
): Promise<TestUser> {
  // Unique per call: the auth rate limiter is keyed on IP *and* email, so reusing one address
  // across a whole suite would eventually trip it and fail a test for the wrong reason.
  const email = overrides.email ?? `user-${++sequence}-${Date.now()}@example.com`;

  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({
      email,
      name: `Test User ${sequence}`,
      password: overrides.password ?? 'correct-horse-battery-staple',
    })
    .expect(201);

  return { id: res.body.user.id, email, accessToken: res.body.accessToken };
}

export function authHeaderFor(user: TestUser): string {
  return `Bearer ${user.accessToken}`;
}

/** Creates a workspace and enrols its owner, which is what a real create endpoint will do later. */
export async function createWorkspace(owner: TestUser, slug = `ws-${++sequence}`): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into workspaces (slug, name, owner_id) values ($1, $2, $3) returning id`,
    [slug, slug, owner.id],
  );

  const row = rows[0];
  if (!row) throw new Error('failed to create workspace fixture');

  await addMember(row.id, owner, 'owner');
  return row.id;
}

export async function addMember(
  workspaceId: string,
  user: TestUser,
  role: WorkspaceRole,
): Promise<void> {
  await pool.query(
    `insert into workspace_members (workspace_id, user_id, role)
     values ($1, $2, $3)
     on conflict (workspace_id, user_id) do update set role = excluded.role`,
    [workspaceId, user.id, role],
  );
}
