export interface Project {
  id: string;
  workspaceId: string;
  key: string;
  name: string;
  description: string | null;
  /**
   * ISO timestamp, or null when the project is active. The API exposes `archived` as a boolean on
   * the way in and this timestamp on the way out — knowing *when* something was archived is free
   * to store and impossible to recover later.
   */
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Exactly the columns the repository selects, in database shape. Never leaves the repository. */
export interface ProjectRow {
  id: string;
  workspace_id: string;
  key: string;
  name: string;
  description: string | null;
  archived_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
