import { db } from '../../db/pool.js';
import type { Queryable } from '../../db/transaction.js';
import type { CreateCommentInput, ListCommentsQuery } from './tasks.schemas.js';

export interface Comment {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

interface CommentRow {
  id: string;
  task_id: string;
  author_id: string;
  author_name: string;
  body: string;
  created_at: Date;
  updated_at: Date;
}

function toComment(row: CommentRow): Comment {
  return {
    id: row.id,
    taskId: row.task_id,
    authorId: row.author_id,
    authorName: row.author_name,
    body: row.body,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

// The author's name comes from a join rather than a second lookup per comment — the same N+1 the
// task list avoids, in miniature. A comment thread is exactly where the naive version hurts.
const COLUMNS = `c.id, c.task_id, c.author_id, u.name as author_name, c.body,
                 c.created_at, c.updated_at`;

export async function findAllForTask(
  taskId: string,
  query: ListCommentsQuery,
  client: Queryable = db,
): Promise<Comment[]> {
  const { rows } = await client.query<CommentRow>(
    `select ${COLUMNS}
       from comments c
       join users u on u.id = c.author_id
      where c.task_id = $1
      order by c.created_at asc, c.id asc
      limit $2 offset $3`,
    [taskId, query.limit, (query.page - 1) * query.limit],
  );

  return rows.map(toComment);
}

export async function countForTask(taskId: string, client: Queryable = db): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    'select count(*)::int as count from comments where task_id = $1',
    [taskId],
  );
  return rows[0]?.count ?? 0;
}

export async function insert(
  input: CreateCommentInput & { taskId: string; authorId: string },
  client: Queryable = db,
): Promise<Comment> {
  const { rows } = await client.query<CommentRow>(
    `with inserted as (
       insert into comments (task_id, author_id, body)
       values ($1, $2, $3)
       returning id, task_id, author_id, body, created_at, updated_at
     )
     select inserted.id, inserted.task_id, inserted.author_id, u.name as author_name,
            inserted.body, inserted.created_at, inserted.updated_at
       from inserted
       join users u on u.id = inserted.author_id`,
    [input.taskId, input.authorId, input.body],
  );

  const row = rows[0];
  if (!row) {
    throw new Error('insert into comments returned no row');
  }
  return toComment(row);
}
