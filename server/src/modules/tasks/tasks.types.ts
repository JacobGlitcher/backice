export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Task {
  id: string;
  projectId: string;
  /** Per-project, human-readable. `reference` is what a person actually quotes: "API-14". */
  number: number;
  reference: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  createdBy: string;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Present only on the list endpoint. It is the N+1 that this module exists to demonstrate: the
   * obvious implementation runs one count query per task, and the correct one is a single join.
   */
  commentCount?: number;
}

export interface TaskRow {
  id: string;
  project_id: string;
  number: number;
  project_key: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_id: string | null;
  created_by: string;
  due_at: Date | null;
  created_at: Date;
  updated_at: Date;
  comment_count?: string | number;
}
