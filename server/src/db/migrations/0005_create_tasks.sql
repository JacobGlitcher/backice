-- Rollback:
--   drop trigger if exists tasks_set_updated_at on tasks;
--   drop table if exists tasks;

create table tasks (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid        not null references projects (id) on delete cascade,
  -- set null, and therefore nullable: an unassigned task is a normal state, and removing a person
  -- from the system must not delete the work itself. This is the single most common place people
  -- reach for cascade and regret it.
  assignee_id uuid                 references users (id)    on delete set null,
  -- restrict: authorship is a fact about history. It is not allowed to become null, and the task
  -- must not disappear, so the user delete fails instead.
  created_by  uuid        not null references users (id)    on delete restrict,
  title       text        not null check (length(title) between 1 and 200),
  description text,
  -- A text column plus a check constraint rather than a native Postgres enum. Adding a value to an
  -- enum type is awkward to reverse and locks oddly; changing a check constraint is one ordinary
  -- migration. The tradeoff is a slightly larger column — irrelevant here.
  status      text        not null default 'todo'   check (status   in ('todo', 'in_progress', 'blocked', 'done')),
  priority    text        not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  due_at      timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- The default task list: one project, newest first. Composite order is equality column first,
-- sort column second — that way Postgres can seek straight to the project's slice of the index and
-- then read it in already-sorted order, with no sort step at all.
create index idx_tasks_project_id_created_at on tasks (project_id, created_at desc);

-- "Tasks assigned to me". Partial, because rows where assignee_id is null can never match a
-- `where assignee_id = $1` lookup, so there is no reason to store them in the index.
create index idx_tasks_assignee_id on tasks (assignee_id) where assignee_id is not null;

-- Not for any query we run — it exists so the `on delete restrict` check above can use an index
-- instead of scanning every task each time a user delete is attempted.
create index idx_tasks_created_by on tasks (created_by);

-- Deliberately NOT indexed yet: (project_id, status). Filtering the task list by status is coming
-- in Milestone 2, and adding the index *after* seeing `explain analyze` report a filter step is
-- the exercise. Indexes are added because a measured query needs one, not because a column looks
-- filterable.

create trigger tasks_set_updated_at
  before update on tasks
  for each row execute function set_updated_at();
