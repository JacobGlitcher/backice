import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';
import { logger } from '../config/logger.js';

/**
 * A migration runner in ~80 lines, on purpose.
 *
 * LEARNING: this is a library you could install, but the concept is three ideas — a table of what
 * has already run, files sorted by name, and a transaction per file. Postgres has *transactional
 * DDL*, so a migration that fails halfway leaves the schema untouched. (Most other databases do
 * not, which is why migration tooling elsewhere is far more complicated.)
 */
const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

async function ensureMigrationsTable(): Promise<void> {
  await pool.query(`
    create table if not exists schema_migrations (
      version    text primary key,
      applied_at timestamptz not null default now()
    )
  `);
}

async function migrationFiles(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS_DIR);
  // Filename order is apply order — which is why they are zero-padded (0001, 0002, … 0010).
  return entries.filter((name) => name.endsWith('.sql')).sort();
}

async function appliedVersions(): Promise<Set<string>> {
  const { rows } = await pool.query<{ version: string }>('select version from schema_migrations');
  return new Set(rows.map((row) => row.version));
}

async function up(): Promise<void> {
  await ensureMigrationsTable();
  const applied = await appliedVersions();
  const pending = (await migrationFiles()).filter((file) => !applied.has(file));

  if (pending.length === 0) {
    logger.info('no pending migrations');
    return;
  }

  for (const file of pending) {
    const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
    const client = await pool.connect();

    try {
      await client.query('begin');
      await client.query(sql);
      // The version is recorded inside the same transaction as the schema change, so the two can
      // never disagree: either both happened or neither did.
      await client.query('insert into schema_migrations (version) values ($1)', [file]);
      await client.query('commit');
      logger.info({ migration: file }, 'applied');
    } catch (err) {
      await client.query('rollback');
      logger.error({ migration: file, err }, 'migration failed, rolled back');
      throw err;
    } finally {
      client.release(); // the leak that eventually exhausts the pool
    }
  }

  logger.info({ count: pending.length }, 'migrations complete');
}

async function status(): Promise<void> {
  await ensureMigrationsTable();
  const applied = await appliedVersions();
  const files = await migrationFiles();

  for (const file of files) {
    logger.info(
      { migration: file, applied: applied.has(file) },
      applied.has(file) ? '✓' : 'pending',
    );
  }
  logger.info({ total: files.length, applied: applied.size }, 'migration status');
}

const command = process.argv[2] ?? 'up';

try {
  if (command === 'up') {
    await up();
  } else if (command === 'status') {
    await status();
  } else {
    logger.error({ command }, 'unknown command — use "up" or "status"');
    process.exitCode = 1;
  }
} catch (err) {
  logger.error({ err }, 'migration run failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
