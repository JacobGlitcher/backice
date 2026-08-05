import { z } from 'zod';

/** Mirrors the check constraints in migration 0005 — the database is what actually enforces these. */
const status = z.enum(['todo', 'in_progress', 'blocked', 'done']);
const priority = z.enum(['low', 'medium', 'high', 'urgent']);

export const projectScopeParams = z.object({ projectId: z.uuid() });
export const taskIdParams = z.object({ id: z.uuid() });

export const createTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(10_000).nullish(),
    status: status.optional(),
    priority: priority.optional(),
    // Accepted, because assigning work to someone else is the point. The service still checks that
    // the assignee is a member of the workspace — otherwise this field would be a way to attach a
    // stranger's id to your task.
    assigneeId: z.uuid().nullish(),
    dueAt: z.iso.datetime().nullish(),
  })
  .strict();

export type CreateTaskInput = z.infer<typeof createTaskSchema>;

/** `number`, `projectId` and `createdBy` are absent: all three are facts, not preferences. */
export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(10_000).nullish(),
    status: status.optional(),
    priority: priority.optional(),
    assigneeId: z.uuid().nullish(),
    dueAt: z.iso.datetime().nullish(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });

export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const listTasksQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z
    .enum(['createdAt:desc', 'createdAt:asc', 'number:asc', 'number:desc', 'dueAt:asc'])
    .default('createdAt:desc'),
  status: status.optional(),
  // `me` is resolved to the caller's id in the service. A client should not have to know its own
  // uuid to ask the obvious question.
  assigneeId: z.union([z.uuid(), z.literal('me'), z.literal('none')]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export type ListTasksQuery = z.infer<typeof listTasksQuery>;
export type TaskSort = ListTasksQuery['sort'];

export const createCommentSchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();

export type CreateCommentInput = z.infer<typeof createCommentSchema>;

export const listCommentsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListCommentsQuery = z.infer<typeof listCommentsQuery>;
