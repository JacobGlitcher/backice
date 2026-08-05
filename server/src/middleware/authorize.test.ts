import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError, UnauthorizedError } from '../shared/errors.js';
import type { AuthUser } from '../shared/types.js';
import { authorize } from './authorize.js';

/**
 * `authorize` is pure — no database, no HTTP — so it is a unit test. It is also currently the one
 * piece of the auth stack no route mounts: there is no platform-admin endpoint yet, and workspace
 * permissions go through `workspaces.service.requireMembership` instead, because they need a read.
 * These tests are what keep it honest until such a route exists.
 */

function fakeRequest(user?: AuthUser): Request {
  return { user } as Request;
}

const res = {} as Response;

describe('authorize', () => {
  it('calls next for a matching role', () => {
    const next = vi.fn();

    authorize('admin')(fakeRequest({ id: 'u1', role: 'admin' }), res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });

  it('accepts any of several roles', () => {
    const next = vi.fn();

    authorize('user', 'admin')(fakeRequest({ id: 'u1', role: 'user' }), res, next);

    expect(next).toHaveBeenCalledOnce();
  });

  it('throws 403 for a role that is not allowed', () => {
    // 403, not 401: the caller is known, and retrying with the same credentials will never help.
    expect(() => authorize('admin')(fakeRequest({ id: 'u1', role: 'user' }), res, vi.fn())).toThrow(
      ForbiddenError,
    );
  });

  it('throws 401 when authenticate did not run', () => {
    // Mounting this without `authenticate` should be a clean 401, not a TypeError on `user.role`.
    expect(() => authorize('admin')(fakeRequest(), res, vi.fn())).toThrow(UnauthorizedError);
  });

  it('never calls next on a rejection', () => {
    const next = vi.fn();

    expect(() => authorize('admin')(fakeRequest({ id: 'u1', role: 'user' }), res, next)).toThrow();
    expect(next).not.toHaveBeenCalled();
  });
});
