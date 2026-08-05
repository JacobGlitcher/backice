import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DURATION_PATTERN } from '../shared/duration.js';

// LEARNING: this is the only file in the codebase that touches `process.env`.
// The repo-root `.env` is loaded here. `process.loadEnvFile` does NOT overwrite variables that
// are already set, so a real environment (Docker, CI, the test setup) always wins over the file.
// That precedence is what makes the same build work in every environment.
const ENV_FILE = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  // A short secret is a guessable secret. Refuse to boot rather than pretend to be secure.
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  // Validated as a shape, not just a string: these feed both `jwt.expiresIn` and a cookie `maxAge`,
  // and a typo like "15min" would otherwise become a silent NaN somewhere far from here.
  ACCESS_TOKEN_TTL: z
    .string()
    .regex(DURATION_PATTERN, 'Expected a duration like 15m, 2h or 30d')
    .default('15m'),
  REFRESH_TOKEN_TTL: z
    .string()
    .regex(DURATION_PATTERN, 'Expected a duration like 15m, 2h or 30d')
    .default('30d'),

  // Comma-separated in the environment, an array everywhere else.
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // The logger itself depends on env, so this one place uses console deliberately.
  console.error('\n✗ Invalid environment configuration:\n');
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  console.error(`\n  Checked: ${ENV_FILE}`);
  console.error('  Compare it against .env.example, then start again.\n');
  // Exit rather than default. A service that boots without its secret fails at 3am instead of now.
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
