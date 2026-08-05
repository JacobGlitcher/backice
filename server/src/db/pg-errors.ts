/**
 * Postgres reports constraint failures as SQLSTATE codes. They are stable across versions and
 * drivers, which is why code branches on them and never on the message text.
 *
 * LEARNING: this is what lets you drop check-then-insert. "Does this key already exist?" followed
 * by an insert is a race — two concurrent requests can both read "no" and both try to write. The
 * unique index is the only thing that decides atomically, so the correct shape is: attempt the
 * write, and translate the violation into a 409.
 */
export const UNIQUE_VIOLATION = '23505';
export const FOREIGN_KEY_VIOLATION = '23503';
export const CHECK_VIOLATION = '23514';

interface PgErrorShape {
  code?: string;
  /** The constraint that failed, e.g. `projects_workspace_id_key_key`. */
  constraint?: string;
}

function asPgError(err: unknown): PgErrorShape {
  return typeof err === 'object' && err !== null ? (err as PgErrorShape) : {};
}

/**
 * Naming the constraint matters once a table has more than one unique index — otherwise a duplicate
 * slug and a duplicate key both become the same 409 and the client cannot tell them apart.
 */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const pgError = asPgError(err);
  if (pgError.code !== UNIQUE_VIOLATION) return false;
  return constraint === undefined || pgError.constraint === constraint;
}

export function isForeignKeyViolation(err: unknown, constraint?: string): boolean {
  const pgError = asPgError(err);
  if (pgError.code !== FOREIGN_KEY_VIOLATION) return false;
  return constraint === undefined || pgError.constraint === constraint;
}
