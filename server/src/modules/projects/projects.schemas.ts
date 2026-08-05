import { z } from 'zod';

/**
 * The edge of the system. Everything below this file receives data that is already the right shape,
 * so no service ever re-parses raw input.
 */

/** Mirrors the `check (key ~ '^[A-Z][A-Z0-9]{1,9}$')` constraint in migration 0004. */
const projectKey = z
  .string()
  .regex(
    /^[A-Z][A-Z0-9]{1,9}$/,
    'Key must be 2–10 uppercase letters or digits, starting with a letter',
  );

export const workspaceScopeParams = z.object({
  workspaceId: z.uuid(),
});

export const projectIdParams = z.object({
  id: z.uuid(),
});

/**
 * `.strict()` is the whole defence against mass assignment: an unknown key is a 400 rather than a
 * value silently dropped. Without it, a client posting `{"workspaceId": "<someone else's>"}` gets a
 * cheerful 201 and no hint that the field was ignored — and the day someone spreads `req.body` into
 * an insert, it stops being ignored.
 */
export const createProjectSchema = z
  .object({
    key: projectKey,
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).nullish(),
  })
  .strict();

export type CreateProjectInput = z.infer<typeof createProjectSchema>;

/**
 * `key` is deliberately absent: it appears in task references ("API-14"), so changing it would
 * invalidate every link that ever pointed at this project. Immutable by design, not by oversight.
 *
 * `.refine` rejects `{}` — an empty PATCH is almost always a client bug, and answering 200 to it
 * hides the bug behind a success.
 */
export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).nullish(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });

export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

/**
 * LEARNING: `z.coerce.boolean()` would be a bug here. It follows JavaScript truthiness, so the
 * string "false" — which is exactly what `?archived=false` delivers — coerces to `true`, and the
 * filter silently means the opposite of what was asked. Parse the two literal strings instead.
 */
const queryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true');

export const listProjectsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  // The cap is not politeness — without it a client can ask for a million rows and the query holds
  // a connection while Postgres materialises them.
  limit: z.coerce.number().int().min(1).max(100).default(20),
  // An allowlist, never a free string. `ORDER BY` takes an identifier, and an identifier cannot be
  // a bound parameter — so this enum is the only thing standing between a query and SQL injection.
  sort: z
    .enum(['createdAt:desc', 'createdAt:asc', 'name:asc', 'name:desc', 'key:asc'])
    .default('createdAt:desc'),
  q: z.string().trim().min(1).max(100).optional(),
  archived: queryBoolean.optional(),
});

export type ListProjectsQuery = z.infer<typeof listProjectsQuery>;
export type ProjectSort = ListProjectsQuery['sort'];
