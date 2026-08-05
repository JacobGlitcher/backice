import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Optional: a repo-root `.env.test` can override the default. It is gitignored.
const ENV_TEST_FILE = fileURLToPath(new URL('../../.env.test', import.meta.url));
if (existsSync(ENV_TEST_FILE)) {
  process.loadEnvFile(ENV_TEST_FILE);
}

/**
 * Deliberately does NOT fall back to `DATABASE_URL`. If a developer has that exported in their
 * shell pointing at the dev database, falling back would let the suite truncate real data.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://app:app@localhost:5433/app_test';

/**
 * The guard that will one day save your development data. The integration suite truncates tables;
 * pointed at the wrong database that is a destructive operation with no undo.
 */
export function assertTestDatabase(connectionString: string): void {
  const name = new URL(connectionString).pathname.slice(1);
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run integration tests against database "${name}" — the name must end in "_test". ` +
        `Set TEST_DATABASE_URL to point at app_test.`,
    );
  }
}
