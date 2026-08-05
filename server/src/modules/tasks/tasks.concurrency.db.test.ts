import { describe, expect, it, vi } from 'vitest';
import { db, pool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import * as tasksRepository from './tasks.repository.js';
import * as commentsRepository from './comments.repository.js';

/**
 * The two Milestone 5 lessons, measured rather than asserted.
 *
 * Both of these are the kind of bug that never shows up in a test suite that mocks the database:
 * a lost update needs two real connections racing, and an N+1 needs a real query count.
 */

async function seedProject(): Promise<{ projectId: string; userId: string }> {
  const { rows } = await pool.query<{ user_id: string; project_id: string }>(
    `with u as (
       insert into users (email, name, password_hash)
       values ('race@example.com', 'Race', 'x') returning id
     ), w as (
       insert into workspaces (slug, name, owner_id) select 'race', 'Race', u.id from u returning id
     ), p as (
       insert into projects (workspace_id, key, name) select w.id, 'RACE', 'Race' from w returning id
     )
     select u.id as user_id, p.id as project_id from u, p`,
  );

  const row = rows[0];
  if (!row) throw new Error('failed to seed');
  return { projectId: row.project_id, userId: row.user_id };
}

describe('concurrent task creation', () => {
  it('gives every task a distinct number under a real race', async () => {
    const { projectId, userId } = await seedProject();

    // Ten transactions on ten different connections, started together. Without the row lock in
    // `insertWithNextNumber`, several of these read the same `max(number)` and collide.
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        withTransaction((tx) =>
          tasksRepository.insertWithNextNumber(
            { projectId, createdBy: userId, title: `Task ${i}` },
            tx,
          ),
        ),
      ),
    );

    const numbers = results.map((task) => task.number).sort((a, b) => a - b);

    // No duplicates, no gaps. The unique constraint would have caught duplicates as an error; the
    // point of `for update` is that there is no error to catch in the first place.
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(results.map((t) => t.reference)).toContain('RACE-10');
  });

  it('rolls back the number when the surrounding transaction fails', async () => {
    const { projectId, userId } = await seedProject();

    await withTransaction((tx) =>
      tasksRepository.insertWithNextNumber({ projectId, createdBy: userId, title: 'First' }, tx),
    );

    // Deliberately break a transaction halfway and watch the rollback: the insert succeeded, then
    // the unit of work failed, so neither the row nor the consumed number survives.
    await expect(
      withTransaction(async (tx) => {
        await tasksRepository.insertWithNextNumber(
          { projectId, createdBy: userId, title: 'Doomed' },
          tx,
        );
        throw new Error('something went wrong after the insert');
      }),
    ).rejects.toThrow('something went wrong');

    const after = await withTransaction((tx) =>
      tasksRepository.insertWithNextNumber({ projectId, createdBy: userId, title: 'Third' }, tx),
    );

    // 2, not 3 — the doomed task's number was never really taken.
    expect(after.number).toBe(2);

    const { rows } = await pool.query<{ count: number }>(
      'select count(*)::int as count from tasks where project_id = $1',
      [projectId],
    );
    expect(rows[0]?.count).toBe(2);
  });
});

describe('N+1', () => {
  it('answers the same thing in one query that the naive version needs 1 + N for', async () => {
    const { projectId, userId } = await seedProject();

    for (let i = 0; i < 8; i += 1) {
      const task = await withTransaction((tx) =>
        tasksRepository.insertWithNextNumber({ projectId, createdBy: userId, title: `T${i}` }, tx),
      );
      // Leave one task with no comments at all — that is the row an inner join would silently drop.
      if (i > 0) {
        await commentsRepository.insert({ taskId: task.id, authorId: userId, body: 'hi' });
      }
    }

    const filters = { projectId, page: 1, limit: 20, sort: 'number:asc' as const };

    const spy = vi.spyOn(db, 'query');
    const joined = await tasksRepository.findAll(filters);
    const joinedQueries = spy.mock.calls.length;

    spy.mockClear();
    const looped = await tasksRepository.findAllNaive(filters);
    const naiveQueries = spy.mock.calls.length;
    spy.mockRestore();

    // Identical answers…
    expect(joined.map((t) => t.commentCount)).toEqual(looped.map((t) => t.commentCount));
    // …at very different cost. 1 versus 1 + 8, and the gap grows with the page size, which is why
    // this only hurts in production where the pages are full.
    expect(joinedQueries).toBe(1);
    expect(naiveQueries).toBe(1 + 8);

    // The task with no comments is still in the list, reported as 0. A plain `join comments` with a
    // `group by` would have dropped it and turned a report into a filter.
    expect(joined).toHaveLength(8);
    expect(joined[0]?.commentCount).toBe(0);
  });
});
