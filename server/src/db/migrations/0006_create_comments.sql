-- Rollback:
--   drop trigger if exists comments_set_updated_at on comments;
--   drop table if exists comments;

create table comments (
  id         uuid primary key default gen_random_uuid(),
  -- cascade: comments are part of the task. Nothing about them survives it.
  task_id    uuid        not null references tasks (id) on delete cascade,
  -- restrict, for the same reason as tasks.created_by — authorship is history.
  author_id  uuid        not null references users (id) on delete restrict,
  body       text        not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A task's comment thread, oldest first — the order it is actually read in.
create index idx_comments_task_id_created_at on comments (task_id, created_at);

-- Again for the delete-time check rather than for a query of ours.
create index idx_comments_author_id on comments (author_id);

create trigger comments_set_updated_at
  before update on comments
  for each row execute function set_updated_at();
