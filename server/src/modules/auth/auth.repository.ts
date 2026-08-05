import { pool } from '../../db/pool.js';
import type { Queryable } from '../../db/transaction.js';

/**
 * Stored sessions. The raw token never appears here — only its SHA-256 — so nothing in this file
 * can hand out a working credential, not even by logging a row.
 */
export interface StoredRefreshToken {
  id: string;
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

interface RefreshTokenRow {
  id: string;
  user_id: string;
  expires_at: Date;
  revoked_at: Date | null;
}

function toStoredRefreshToken(row: RefreshTokenRow): StoredRefreshToken {
  return {
    id: row.id,
    userId: row.user_id,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

export async function insert(
  input: { userId: string; tokenHash: string; expiresAt: Date },
  client: Queryable = pool,
): Promise<StoredRefreshToken> {
  const { rows } = await client.query<RefreshTokenRow>(
    `insert into refresh_tokens (user_id, token_hash, expires_at)
     values ($1, $2, $3)
     returning id, user_id, expires_at, revoked_at`,
    [input.userId, input.tokenHash, input.expiresAt],
  );

  const row = rows[0];
  if (!row) {
    throw new Error('insert into refresh_tokens returned no row');
  }
  return toStoredRefreshToken(row);
}

/**
 * Deliberately returns revoked and expired rows too. The service needs to tell "no such token" from
 * "a token that was already used" — the second one means someone is replaying a stolen credential,
 * and the response to that is not the same.
 */
export async function findByHash(
  tokenHash: string,
  client: Queryable = pool,
): Promise<StoredRefreshToken | null> {
  const { rows } = await client.query<RefreshTokenRow>(
    `select id, user_id, expires_at, revoked_at from refresh_tokens where token_hash = $1`,
    [tokenHash],
  );

  const row = rows[0];
  return row ? toStoredRefreshToken(row) : null;
}

/** Idempotent: `revoked_at is null` means revoking twice keeps the first timestamp. */
export async function revokeById(id: string, client: Queryable = pool): Promise<void> {
  await client.query(
    `update refresh_tokens set revoked_at = now() where id = $1 and revoked_at is null`,
    [id],
  );
}

/** The panic button — used when a revoked token is presented again. */
export async function revokeAllForUser(userId: string, client: Queryable = pool): Promise<number> {
  const result = await client.query(
    `update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null`,
    [userId],
  );
  return result.rowCount ?? 0;
}
