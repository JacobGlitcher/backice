import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { isUniqueViolation } from '../../db/pg-errors.js';
import { withTransaction } from '../../db/transaction.js';
import { ConflictError, UnauthorizedError } from '../../shared/errors.js';
import { parseDuration } from '../../shared/duration.js';
import * as usersRepository from '../users/users.repository.js';
import type { User } from '../users/users.types.js';
import * as authRepository from './auth.repository.js';
import type { LoginInput, RegisterInput } from './auth.schemas.js';

/**
 * The two halves of the session, and why they are different things:
 *
 * - the **access token** is a signed claim the server does not store. That is what makes it fast,
 *   and it is exactly why it cannot be revoked — so its blast radius is bounded by being short.
 * - the **refresh token** is opaque random bytes whose *hash* is a row in the database. That row is
 *   the session. It can be revoked, rotated and counted, which is what makes logout mean something.
 */
export interface IssuedSession {
  user: User;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const ACCESS_TOKEN_SECONDS = Math.floor(parseDuration(env.ACCESS_TOKEN_TTL) / 1000);
const REFRESH_TOKEN_MS = parseDuration(env.REFRESH_TOKEN_TTL);

function signAccessToken(user: Pick<User, 'id' | 'role'>): string {
  // A JWT payload is base64, not encrypted: anyone holding the token can read it. `sub` and `role`
  // only — nothing private, and nothing the server would be embarrassed to see in a log.
  return jwt.sign({ role: user.role }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: ACCESS_TOKEN_SECONDS,
    algorithm: 'HS256',
  });
}

/**
 * SHA-256, not argon2 — and that is not an inconsistency. Argon2 is slow on purpose because a
 * password is low-entropy and guessable. This token is 256 bits of randomness, so there is nothing
 * to guess; all the hash has to do is make a leaked database useless, and it runs on every refresh.
 */
function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

async function issueSession(user: User): Promise<IssuedSession> {
  const refreshToken = randomBytes(32).toString('base64url');
  const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_MS);

  await authRepository.insert({
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    expiresAt: refreshExpiresAt,
  });

  return { user, accessToken: signAccessToken(user), refreshToken, refreshExpiresAt };
}

/**
 * A real argon2 hash of a random string, computed once and reused.
 *
 * LEARNING: this exists so that logging in with an unknown email costs the same ~100ms as logging
 * in with a known one. Without it, "wrong password" is slow and "no such user" is fast, and the
 * difference is measurable over a few hundred requests — an account enumeration oracle that no
 * amount of care in the *response body* can close.
 */
let decoyHash: Promise<string> | undefined;
function getDecoyHash(): Promise<string> {
  decoyHash ??= argon2.hash(randomBytes(32).toString('hex'), { type: argon2.argon2id });
  return decoyHash;
}

export async function register(input: RegisterInput): Promise<IssuedSession> {
  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });

  let user: User;
  try {
    user = await usersRepository.insert({
      email: input.email,
      name: input.name,
      passwordHash,
    });
  } catch (err) {
    // The unique index decides, not a preceding "is this email free?" query that two concurrent
    // registrations would both pass.
    if (isUniqueViolation(err, 'users_email_key')) {
      throw new ConflictError('EMAIL_TAKEN', 'An account with that email already exists');
    }
    throw err;
  }

  return issueSession(user);
}

export async function login(input: LoginInput): Promise<IssuedSession> {
  const found = await usersRepository.findByEmailWithPasswordHash(input.email);

  if (!found) {
    // Spend the same CPU we would have spent verifying a real hash, then fail identically.
    await argon2.verify(await getDecoyHash(), input.password).catch(() => false);
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const ok = await argon2.verify(found.passwordHash, input.password);
  if (!ok) {
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  // `passwordHash` is dropped here and never travels further. The rest of the codebase only ever
  // sees the `User` type, which has no field for it.
  const { passwordHash: _discarded, ...user } = found;
  return issueSession(user);
}

/**
 * Rotation: every refresh issues a new token and kills the old one, so a stolen token is only
 * useful until the legitimate client next refreshes.
 *
 * That is also what makes theft *detectable*. If a token that was already revoked comes back, two
 * parties are holding it — the thief and the victim — and there is no way to tell which one is
 * calling. So every session for that user is revoked and both are forced to log in again.
 */
export async function refresh(rawToken: string | undefined): Promise<IssuedSession> {
  if (!rawToken) {
    throw new UnauthorizedError('Missing refresh token');
  }

  const stored = await authRepository.findByHash(hashToken(rawToken));

  if (!stored) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  if (stored.revokedAt) {
    await authRepository.revokeAllForUser(stored.userId);
    throw new UnauthorizedError('Refresh token has already been used');
  }

  if (stored.expiresAt.getTime() <= Date.now()) {
    throw new UnauthorizedError('Refresh token has expired');
  }

  const user = await usersRepository.findById(stored.userId);
  if (!user) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  // Revoke-and-issue is one unit of work: a crash between the two must not leave the client with no
  // usable token, or with two.
  return withTransaction(async (client) => {
    await authRepository.revokeById(stored.id, client);

    const refreshToken = randomBytes(32).toString('base64url');
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_MS);

    await authRepository.insert(
      { userId: user.id, tokenHash: hashToken(refreshToken), expiresAt: refreshExpiresAt },
      client,
    );

    return { user, accessToken: signAccessToken(user), refreshToken, refreshExpiresAt };
  });
}

/**
 * Revokes the stored session. The access token stays valid until it expires — there is no way to
 * un-sign it — which is the accepted cost of stateless auth and the entire reason its TTL is 15
 * minutes rather than 15 hours.
 *
 * Never reports whether the token was real: logout must not become an oracle for guessing tokens.
 */
export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;

  const stored = await authRepository.findByHash(hashToken(rawToken));
  if (stored) {
    await authRepository.revokeById(stored.id);
  }
}
