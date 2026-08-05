import type { RequestHandler } from 'express';
import { ForbiddenError } from '../shared/errors.js';
import { requireUser } from '../shared/types.js';
import type { UserRole } from '../modules/users/users.types.js';

/**
 * Platform-role gate. Assumes `authenticate` ran first — mount it as
 * `authenticate, authorize('admin')`.
 *
 * 401 vs 403 is the distinction people get wrong: 401 means "I don't know who you are, authenticate
 * and retry"; 403 means "I know exactly who you are, and the answer is still no". Retrying with the
 * same credentials will never turn a 403 into a 200.
 *
 * This only handles *roles*, which are a property of the token. Ownership — "is this workspace
 * yours?" — cannot live here, because answering it needs a database read; that check belongs in the
 * service. See `workspaces.service.requireMembership`.
 */
export function authorize(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    const user = requireUser(req);

    if (!roles.includes(user.role)) {
      throw new ForbiddenError();
    }

    next();
  };
}
