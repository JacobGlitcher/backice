import { pool } from '../../db/pool.js';
import type { Queryable } from '../../db/transaction.js';
import type {
  User,
  UserRow,
  UserRowWithPasswordHash,
  UserWithPasswordHash,
} from './users.types.js';

/** The safe column list. `password_hash` is never in it. */
const COLUMNS = `id, email, name, role, created_at, updated_at`;

function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function findById(id: string, client: Queryable = pool): Promise<User | null> {
  const { rows } = await client.query<UserRow>(`select ${COLUMNS} from users where id = $1`, [id]);

  const row = rows[0];
  return row ? toUser(row) : null;
}

/**
 * The one function that reads the hash, named so it is obvious at every call site. Only the login
 * path may use it.
 */
export async function findByEmailWithPasswordHash(
  email: string,
  client: Queryable = pool,
): Promise<UserWithPasswordHash | null> {
  // `email` is citext, so this comparison is case-insensitive in the database — no `lower()` on
  // either side, which would also have disabled the unique index.
  const { rows } = await client.query<UserRowWithPasswordHash>(
    `select ${COLUMNS}, password_hash from users where email = $1`,
    [email],
  );

  const row = rows[0];
  return row ? { ...toUser(row), passwordHash: row.password_hash } : null;
}

export async function insert(
  input: { email: string; name: string; passwordHash: string },
  client: Queryable = pool,
): Promise<User> {
  const { rows } = await client.query<UserRow>(
    `insert into users (email, name, password_hash)
     values ($1, $2, $3)
     returning ${COLUMNS}`,
    [input.email, input.name, input.passwordHash],
  );

  const row = rows[0];
  if (!row) {
    throw new Error('insert into users returned no row');
  }
  // `role` is not accepted from the caller. It defaults to 'user' in the schema, so there is no
  // code path — not even an internal one — that can create an admin through registration.
  return toUser(row);
}
