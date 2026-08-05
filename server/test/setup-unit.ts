/**
 * Unit tests never talk to Postgres, but they do import modules that build a logger. Without this,
 * a test that deliberately exercises an error path prints the whole structured log line to stdout
 * and buries the actual test output.
 *
 * These assignments must happen before `config/env.ts` is evaluated, which is why this is a
 * setupFile — Vitest runs it before importing the test file.
 */
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
