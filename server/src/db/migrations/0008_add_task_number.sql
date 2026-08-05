-- Rollback:
--   drop index if exists idx_tasks_project_id_status;
--   alter table tasks drop constraint if exists tasks_project_id_number_key;
--   alter table tasks drop column if exists number;

-- Per-project task numbers, so a task can be referred to as "API-14" the way every real tracker
-- does. Globally unique ids are uuids and unreadable; humans need a short handle scoped to a
-- project.
--
-- LEARNING: this is the *expand* half of expand/contract, compressed into one migration because no
-- deployed code reads the column yet. Against a running system it would be four steps across two
-- deploys: add the column nullable, backfill, ship code that writes it, and only then add `not
-- null`. Doing all four at once is safe here and would be an outage there — adding a `not null`
-- column that running instances don't populate rejects every insert they attempt.
alter table tasks add column number integer;

-- Backfill in one statement rather than a loop. `row_number()` numbers each project's tasks
-- independently thanks to the partition, in the order they were created.
update tasks t
   set number = numbered.rn
  from (
    select id, row_number() over (partition by project_id order by created_at, id) as rn
      from tasks
  ) numbered
 where numbered.id = t.id;

alter table tasks alter column number set not null;

-- The constraint that makes the number meaningful, and the thing the allocation logic has to race
-- against. Its index also serves lookups by ("API", 14).
alter table tasks add constraint tasks_project_id_number_key unique (project_id, number);

-- The index deliberately left out of 0005, now that a query actually needs it: the task list filters
-- by status within a project. Equality columns first, sort column last — so Postgres can seek to the
-- project's slice, then to the status within it, and read the rest already ordered.
create index idx_tasks_project_id_status on tasks (project_id, status, created_at desc);
