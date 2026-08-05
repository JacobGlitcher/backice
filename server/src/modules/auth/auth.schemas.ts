import { z } from 'zod';

export const registerSchema = z
  .object({
    email: z.email().max(254),
    name: z.string().trim().min(1).max(100),
    // The minimum is length, not character classes — length is what actually costs an attacker.
    // The *maximum* is not politeness either: argon2 is deliberately expensive, so an unbounded
    // password is a free way to make the server burn CPU.
    password: z.string().min(12).max(200),
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;

/**
 * Note the asymmetry: login does **not** enforce `min(12)`.
 *
 * A short password here must fail as 401 `INVALID_CREDENTIALS` like any other wrong password. If the
 * schema rejected it with a 400, the difference between the two responses would tell an attacker
 * which of their guesses were even worth making — and the rule would break every account whose
 * password predates the current policy.
 */
export const loginSchema = z
  .object({
    email: z.email().max(254),
    password: z.string().min(1).max(200),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
