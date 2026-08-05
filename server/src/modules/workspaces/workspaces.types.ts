/**
 * The domain entity — what the rest of the codebase passes around, in `camelCase`, with timestamps
 * already serialized. It is deliberately not the database row: `WorkspaceRow` below is `snake_case`
 * with `Date` objects, and it never escapes the repository.
 */
export interface Workspace {
  id: string;
  slug: string;
  name: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

/** Exactly the columns the repository selects. Keeping this honest is what makes the mapper safe. */
export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  owner_id: string;
  created_at: Date;
  updated_at: Date;
}
