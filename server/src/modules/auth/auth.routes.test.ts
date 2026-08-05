import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { pool } from '../../db/pool.js';
import { registerUser } from '../../../test/factories.js';

/**
 * The tests here are the security properties, not the happy paths. Each one corresponds to a way
 * auth is commonly got wrong: leaking which emails exist, storing a usable token, forgetting that
 * logout has to do something server-side, or letting a stolen refresh token be replayed.
 */

const PASSWORD = 'correct-horse-battery-staple';

function uniqueEmail(): string {
  // The auth limiter is keyed on IP + email, so every test uses a fresh address.
  return `auth-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
}

function register(body: Record<string, unknown>) {
  return request(app).post('/api/v1/auth/register').send(body);
}

/** Supertest gives cookies as raw Set-Cookie strings; this pulls the one we care about. */
function refreshCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'];
  const all = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return all.find((cookie) => cookie.startsWith('refresh_token='));
}

describe('POST /api/v1/auth/register', () => {
  it('creates an account and returns a token, never the hash', async () => {
    const email = uniqueEmail();
    const res = await register({ email, name: 'Ada', password: PASSWORD }).expect(201);

    expect(res.body.user).toMatchObject({ email, name: 'Ada', role: 'user' });
    expect(res.body.accessToken).toBeTypeOf('string');
    // The two things that must never be in a response body.
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    expect(JSON.stringify(res.body)).not.toContain('password_hash');
    expect(res.body.refreshToken).toBeUndefined();
  });

  it('puts the refresh token in an httpOnly, sameSite cookie scoped to the auth routes', async () => {
    const res = await register({ email: uniqueEmail(), name: 'Ada', password: PASSWORD }).expect(
      201,
    );
    const cookie = refreshCookie(res);

    expect(cookie).toBeDefined();
    // httpOnly is the difference between "an XSS reads the session" and "an XSS cannot reach it".
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/api/v1/auth');
  });

  it('stores only a hash of the refresh token, never the token itself', async () => {
    const res = await register({ email: uniqueEmail(), name: 'Ada', password: PASSWORD }).expect(
      201,
    );
    const raw = /refresh_token=([^;]+)/.exec(refreshCookie(res) ?? '')?.[1];

    const { rows } = await pool.query<{ token_hash: string }>(
      'select token_hash from refresh_tokens',
    );

    expect(raw).toBeTruthy();
    expect(rows).toHaveLength(1);
    // A leaked database must not contain a working session.
    expect(rows[0]?.token_hash).not.toBe(raw);
    expect(rows[0]?.token_hash).toHaveLength(64); // sha256, hex
  });

  it('never stores the password in a recoverable form', async () => {
    const email = uniqueEmail();
    await register({ email, name: 'Ada', password: PASSWORD }).expect(201);

    const { rows } = await pool.query<{ password_hash: string }>(
      'select password_hash from users where email = $1',
      [email],
    );

    expect(rows[0]?.password_hash).not.toContain(PASSWORD);
    // argon2id, not bcrypt, not a fast hash.
    expect(rows[0]?.password_hash.startsWith('$argon2id$')).toBe(true);
  });

  it('409s a duplicate email', async () => {
    const email = uniqueEmail();
    await register({ email, name: 'Ada', password: PASSWORD }).expect(201);

    const res = await register({ email, name: 'Ada', password: PASSWORD }).expect(409);

    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('treats the email as case-insensitive, matching the citext column', async () => {
    const email = uniqueEmail();
    await register({ email, name: 'Ada', password: PASSWORD }).expect(201);

    await register({ email: email.toUpperCase(), name: 'Ada', password: PASSWORD }).expect(409);
  });

  it('400s a short password', async () => {
    const res = await register({ email: uniqueEmail(), name: 'Ada', password: 'short' }).expect(
      400,
    );

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('400s an attempt to set a role', async () => {
    // `.strict()` is what stops the client from asking for `role: 'admin'` at signup.
    await register({
      email: uniqueEmail(),
      name: 'Ada',
      password: PASSWORD,
      role: 'admin',
    }).expect(400);
  });
});

describe('POST /api/v1/auth/login', () => {
  it('returns a token for correct credentials', async () => {
    const email = uniqueEmail();
    await register({ email, name: 'Ada', password: PASSWORD }).expect(201);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);

    expect(res.body.accessToken).toBeTypeOf('string');
    expect(refreshCookie(res)).toBeDefined();
  });

  it('gives byte-identical answers for a wrong password and an unknown email', async () => {
    const email = uniqueEmail();
    await register({ email, name: 'Ada', password: PASSWORD }).expect(201);

    const wrongPassword = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'definitely-not-the-password' })
      .expect(401);

    const unknownEmail = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail(), password: PASSWORD })
      .expect(401);

    // Any difference at all — code, message, even wording — is an account enumeration oracle.
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('401s rather than 400s for a password below the registration minimum', async () => {
    // A 400 here would tell an attacker which guesses were even worth making, and would lock out
    // any account whose password predates the current policy.
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail(), password: 'short' })
      .expect(401);

    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rate limits repeated attempts against one account', async () => {
    const email = uniqueEmail();
    await register({ email, name: 'Ada', password: PASSWORD }).expect(201);

    let sawRateLimit = false;
    // The limiter allows 10 per IP+email window; the 11th must be refused.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong' });
      if (res.status === 429) {
        sawRateLimit = true;
        expect(res.body.error.code).toBe('RATE_LIMITED');
        break;
      }
    }

    expect(sawRateLimit).toBe(true);
  });
});

describe('GET /api/v1/auth/me', () => {
  it('returns the caller, read fresh from the database', async () => {
    const user = await registerUser();

    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    expect(res.body.id).toBe(user.id);
    expect(res.body.passwordHash).toBeUndefined();
  });

  it('401s without a token', async () => {
    await request(app).get('/api/v1/auth/me').expect(401);
  });

  it('401s a token signed with a different secret', async () => {
    // Forged with the right shape but the wrong key — the signature check is what rejects it.
    const forged =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMDAwMDAwMC0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDAiLCJyb2xlIjoiYWRtaW4ifQ.notavalidsignature';

    await request(app).get('/api/v1/auth/me').set('authorization', `Bearer ${forged}`).expect(401);
  });
});

describe('POST /api/v1/auth/refresh', () => {
  async function loginAndGetCookie(): Promise<string> {
    const res = await register({ email: uniqueEmail(), name: 'Ada', password: PASSWORD }).expect(
      201,
    );
    const cookie = refreshCookie(res);
    if (!cookie) throw new Error('expected a refresh cookie');
    return cookie;
  }

  it('issues a new access token and rotates the refresh token', async () => {
    const first = await loginAndGetCookie();

    const res = await request(app).post('/api/v1/auth/refresh').set('cookie', first).expect(200);

    expect(res.body.accessToken).toBeTypeOf('string');
    const second = refreshCookie(res);
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
  });

  it('rejects the old token once it has been rotated', async () => {
    const first = await loginAndGetCookie();
    await request(app).post('/api/v1/auth/refresh').set('cookie', first).expect(200);

    // This is what rotation buys: a stolen token is only useful until the real client refreshes.
    await request(app).post('/api/v1/auth/refresh').set('cookie', first).expect(401);
  });

  it('revokes every session when a used token is replayed', async () => {
    const first = await loginAndGetCookie();
    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .set('cookie', first)
      .expect(200);
    const second = refreshCookie(rotated);
    if (!second) throw new Error('expected a rotated cookie');

    // Replaying the old one means two parties hold it and there is no way to tell which is calling,
    // so the only safe move is to end every session for that user.
    await request(app).post('/api/v1/auth/refresh').set('cookie', first).expect(401);

    await request(app).post('/api/v1/auth/refresh').set('cookie', second).expect(401);
  });

  it('401s with no cookie at all', async () => {
    await request(app).post('/api/v1/auth/refresh').expect(401);
  });

  it('clears the cookie when the token is rejected', async () => {
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('cookie', 'refresh_token=nonsense')
      .expect(401);

    // Otherwise the browser keeps sending a token that can only ever fail.
    expect(refreshCookie(res)).toContain('refresh_token=;');
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('revokes the session server-side, so the refresh token stops working', async () => {
    const res = await register({ email: uniqueEmail(), name: 'Ada', password: PASSWORD }).expect(
      201,
    );
    const cookie = refreshCookie(res);
    if (!cookie) throw new Error('expected a refresh cookie');

    await request(app).post('/api/v1/auth/logout').set('cookie', cookie).expect(204);

    // The point of storing the hash: logout has a row to act on.
    await request(app).post('/api/v1/auth/refresh').set('cookie', cookie).expect(401);
  });

  it('leaves the access token working until it expires, which is the accepted tradeoff', async () => {
    const reg = await register({ email: uniqueEmail(), name: 'Ada', password: PASSWORD }).expect(
      201,
    );
    const cookie = refreshCookie(reg);
    if (!cookie) throw new Error('expected a refresh cookie');

    await request(app).post('/api/v1/auth/logout').set('cookie', cookie).expect(204);

    // A JWT cannot be un-signed. This is *why* the access TTL is 15 minutes and not 15 hours, and
    // pretending otherwise is the most common misunderstanding about token auth.
    await request(app)
      .get('/api/v1/auth/me')
      .set('authorization', `Bearer ${reg.body.accessToken}`)
      .expect(200);
  });

  it('204s even for a token that was never real, so it cannot be used to probe', async () => {
    await request(app).post('/api/v1/auth/logout').set('cookie', 'refresh_token=nope').expect(204);
  });

  it('204s with no cookie', async () => {
    await request(app).post('/api/v1/auth/logout').expect(204);
  });
});
