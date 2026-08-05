import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { TEST_DATABASE_URL, assertTestDatabase } from './test-env.js';

const run = promisify(execFile);
const SERVER_DIR = fileURLToPath(new URL('../', import.meta.url));

/**
 * Runs once per `vitest` invocation, before any test file.
 *
 * Migrations are applied by shelling out to the real runner rather than reimplementing it — the
 * test database is then built by exactly the same code path as development and production. If the
 * runner is broken, the suite fails here instead of failing mysteriously later.
 */
export async function setup(): Promise<void> {
  assertTestDatabase(TEST_DATABASE_URL);

  await run('npx', ['tsx', 'src/db/migrate.ts', 'up'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      LOG_LEVEL: 'silent',
    },
  });
}
