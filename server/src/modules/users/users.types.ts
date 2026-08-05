/** The platform role, not a workspace role. Workspace permissions live on `workspace_members`. */
export type UserRole = 'user' | 'admin';

/**
 * What any response may contain. Note what is absent: `passwordHash` is not on this type, so a route
 * cannot serialize it even by accident.
 */
export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

/**
 * The login path needs the hash, and nothing else does.
 *
 * LEARNING: making this a *separate type* rather than an optional field on `User` is what turns
 * "don't leak the hash" from a rule people remember into a rule the compiler enforces. A function
 * returning `User` physically cannot carry one, so the only way to leak it is to deliberately reach
 * for `UserWithPasswordHash` — which is easy to spot in review.
 */
export interface UserWithPasswordHash extends User {
  passwordHash: string;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  created_at: Date;
  updated_at: Date;
}

export interface UserRowWithPasswordHash extends UserRow {
  password_hash: string;
}
