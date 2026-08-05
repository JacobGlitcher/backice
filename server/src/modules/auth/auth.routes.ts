import { Router } from 'express';
import type { Request, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { requireUser } from '../../shared/types.js';
import * as usersService from '../users/users.service.js';
import * as authService from './auth.service.js';
import {
  loginSchema,
  registerSchema,
  type LoginInput,
  type RegisterInput,
} from './auth.schemas.js';
import type { IssuedSession } from './auth.service.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'refresh_token';

/**
 * The cookie is scoped to `/api/v1/auth`, so the browser only attaches it to the three routes that
 * can use it. A cookie sent on every request is a cookie included in every CSRF attempt and written
 * into every access log.
 */
const COOKIE_PATH = '/api/v1/auth';

function setRefreshCookie(res: Response, session: IssuedSession): void {
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    // Unreadable from JavaScript. This is the difference between "one XSS reads a token" and "one
    // XSS cannot reach the session at all" — and the reason it is not in localStorage.
    httpOnly: true,
    // HTTPS only outside development, or the cookie travels in clear text on the first request.
    secure: env.NODE_ENV === 'production',
    // CSRF defence: the browser will not attach this to a request initiated by another site.
    sameSite: 'strict',
    path: COOKIE_PATH,
    expires: session.refreshExpiresAt,
  });
}

function clearRefreshCookie(res: Response): void {
  // Every attribute must match the cookie that was set, or the browser treats it as a different
  // cookie and quietly leaves the original in place.
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: COOKIE_PATH,
  });
}

/**
 * Stricter than the global limiter, because these routes are where guessing pays.
 *
 * Keyed on IP **and** email together: keying on IP alone lets an attacker spread guesses for one
 * account across many addresses, and keying on email alone lets an attacker lock a victim out of
 * their own account by hammering it. Both together bound each pair without either failure mode.
 */
function authLimiter(limit: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const body: unknown = req.body;
      const email =
        typeof body === 'object' &&
        body !== null &&
        'email' in body &&
        typeof body.email === 'string'
          ? body.email.toLowerCase()
          : '';
      // `ipKeyGenerator` normalises IPv6 to a /64 subnet — without it, an attacker with a routed
      // IPv6 block gets a fresh bucket for every request.
      return `${ipKeyGenerator(req.ip ?? '')}:${email}`;
    },
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
  });
}

authRouter.post(
  '/register',
  authLimiter(10),
  validate({ body: registerSchema }),
  async (req: Request<Record<string, string>, unknown, RegisterInput>, res: Response) => {
    const session = await authService.register(req.body);
    setRefreshCookie(res, session);
    // The refresh token is never in the body — only in the httpOnly cookie the client cannot read.
    res.status(201).json({ user: session.user, accessToken: session.accessToken });
  },
);

authRouter.post(
  '/login',
  authLimiter(10),
  validate({ body: loginSchema }),
  async (req: Request<Record<string, string>, unknown, LoginInput>, res: Response) => {
    const session = await authService.login(req.body);
    setRefreshCookie(res, session);
    res.json({ user: session.user, accessToken: session.accessToken });
  },
);

authRouter.post('/refresh', authLimiter(60), async (req: Request, res: Response) => {
  const cookies: unknown = req.cookies;
  const raw =
    typeof cookies === 'object' && cookies !== null && REFRESH_COOKIE in cookies
      ? (cookies as Record<string, unknown>)[REFRESH_COOKIE]
      : undefined;

  try {
    const session = await authService.refresh(typeof raw === 'string' ? raw : undefined);
    setRefreshCookie(res, session);
    res.json({ user: session.user, accessToken: session.accessToken });
  } catch (err) {
    // Clear the dead cookie on the way out, so the browser stops sending a token that can only
    // ever fail — and so a client stuck in a refresh loop breaks out of it.
    clearRefreshCookie(res);
    throw err;
  }
});

authRouter.post('/logout', async (req: Request, res: Response) => {
  const cookies: unknown = req.cookies;
  const raw =
    typeof cookies === 'object' && cookies !== null && REFRESH_COOKIE in cookies
      ? (cookies as Record<string, unknown>)[REFRESH_COOKIE]
      : undefined;

  await authService.logout(typeof raw === 'string' ? raw : undefined);
  clearRefreshCookie(res);
  // 204 whether or not the token was real. Reporting "no such session" would let someone probe for
  // valid tokens one guess at a time.
  res.status(204).end();
});

authRouter.get('/me', authenticate, async (req: Request, res: Response) => {
  const actor = requireUser(req);

  // A token whose user has since been deleted verifies perfectly — the signature is still valid, and
  // `authenticate` never reads the database. Loading the row is what catches that, and it is why
  // `/me` returns fresh data rather than echoing the token's claims back.
  res.json(await usersService.getUserOrThrow(actor.id));
});
