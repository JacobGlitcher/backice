import type { Request } from 'express';
import { UnauthorizedError } from './errors.js';
import type { UserRole } from '../modules/users/users.types.js';

/** Everything a handler needs about the caller — exactly the access token's payload, no more. */
export interface AuthUser {
  id: string;
  role: UserRole;
}

/**
 * Module augmentation, so `req.user` is typed rather than reached for with `(req as any).user`.
 *
 * It is deliberately **optional**: most middleware runs before `authenticate`, and on a public route
 * it never runs at all, so a non-optional declaration would be a lie the compiler then helps you
 * believe.
 */
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- required shape for Express augmentation
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * Narrows `req.user` for a route that sits behind `authenticate`.
 *
 * The throw is unreachable when the middleware is wired correctly — which is the point. If someone
 * later mounts this handler without `authenticate`, the result is a clean 401 rather than a
 * `TypeError` reading `id` of undefined, and no `!` is needed to keep the compiler quiet.
 */
// Takes the structural shape rather than `Request`, so it accepts a handler's narrowed
// `Request<{ id: string }, …, ListQuery>` too — those are different types, and a plain `Request`
// parameter would reject every one of them.
export function requireUser(req: Pick<Request, 'user'>): AuthUser {
  if (!req.user) {
    throw new UnauthorizedError();
  }

  return req.user;
}
