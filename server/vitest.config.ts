import { defineConfig } from 'vitest/config';

/**
 * Two suites, and the split is load-bearing (docs/TESTING.md):
 *
 *   unit        — services and pure helpers, repository mocked. Milliseconds.
 *   integration — routes end to end through Supertest against a real Postgres. Tens of ms.
 *
 * Naming is the selector: `*.routes.test.ts` (HTTP) and `*.db.test.ts` (schema and SQL) are
 * integration, everything else is unit.
 */
const INTEGRATION = ['src/**/*.routes.test.ts', 'src/**/*.db.test.ts'];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/**/*.test.ts'],
          exclude: INTEGRATION,
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          include: INTEGRATION,
          globalSetup: ['./test/global-setup.ts'],
          setupFiles: ['./test/setup-integration.ts'],
          // One database, shared by every test file. Parallel files truncating the same tables
          // produce flakes that look exactly like real bugs, so run them one at a time.
          fileParallelism: false,
          maxWorkers: 1,
        },
      },
    ],
  },
});
