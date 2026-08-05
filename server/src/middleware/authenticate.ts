import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { UnauthorizedError } from '../shared/errors.js';
import type { UserRole } from '../modules/users/users.types.js';

/**
 * Answers *who is this*, and nothing else. Whether they may do the thing is `authorize` (roles) or
 * the service (ownership, because it needs a database read).
 *
 * Note there is no database call here at all: the token is self-describing, which is the whole
 * point of a signed claim. The cost is that a user whose role changed keeps the old one until their
 * access token expires — bounded, deliberately, by that token being short-lived.
 */
export const authenticate: RequestHandler = (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');

  if (scheme !== 'Bearer' || !token) {
    throw new UnauthorizedError('Missing or malformed Authorization header');
  }

  let payload: string | jwt.JwtPayload;
  try {
    // LEARNING: `algorithms` is not optional in practice. The algorithm is a field *in the token*,
    // so without pinning it here a forged token can claim `alg: none` — or claim HS256 while the
    // server expects RS256 and verify the signature using the public key as an HMAC secret. Both
    // are real, historical CVEs in JWT libraries.
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    // An expired token is a different situation from a bad one: the client should refresh and
    // retry, not throw the user back to a login screen. Giving it its own code is what lets the
    // frontend tell those apart.
    if (err instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError('Access token expired', 'TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid access token');
  }

  const role = typeof payload === 'string' ? undefined : payload.role;
  const subject = typeof payload === 'string' ? undefined : payload.sub;

  // Checked rather than cast. A token signed by *this* server always has these, but a narrowing
  // that only works if that stays true is a narrowing that fails silently the day it doesn't.
  if (typeof subject !== 'string' || !isUserRole(role)) {
    throw new UnauthorizedError('Invalid access token');
  }

  req.user = { id: subject, role };
  next();
};

function isUserRole(value: unknown): value is UserRole {
  return value === 'user' || value === 'admin';
}
