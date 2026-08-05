-- Rollback:
--   drop trigger if exists projects_set_updated_at on projects;
--   drop table if exists projects;

create table projects (
  id           uuid primary key default gen_random_uuid(),
  -- cascade: a project has no meaning outside its workspace. Deleting the workspace is a
  -- deliberate, explicit act, and its projects (and their tasks, and their comments) go with it.
  workspace_id uuid        not null references workspaces (id) on delete cascade,
  name         text        not null,
  -- The short prefix used in task references, e.g. "API-14". Plain text rather than citext so the
  -- regex below stays case-*sensitive* — citext makes `~` case-insensitive, which would silently
  -- defeat the uppercase rule.
  key          text        not null check (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
  -- Nullable on purpose: a project genuinely may not have a description. Every other nullable
  -- column in this schema should be able to justify itself the same way.
  description  text,
  -- Archived, not deleted. Null means active; this is the soft-delete pattern the `on delete
  -- restrict` rules elsewhere are pushing you towards.
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- Keys are unique per workspace, not globally: two workspaces may each have an "API" project.
  unique (workspace_id, key)
);

-- Deliberately NO separate index on workspace_id. The unique constraint above already created one
-- on (workspace_id, key), and workspace_id is its leading column, so "all projects in this
-- workspace" is already served. A second index would cost write speed and storage for nothing.
-- Check for this before adding an FK index — `\d projects` in psql shows what already exists.

create trigger projects_set_updated_at
  before update on projects
  for each row execute function set_updated_at();
