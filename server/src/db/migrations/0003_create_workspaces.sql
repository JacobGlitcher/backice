-- Rollback:
--   drop table if exists workspace_members;
--   drop trigger if exists workspaces_set_updated_at on workspaces;
--   drop table if exists workspaces;

-- One migration for both tables: a membership row is meaningless without the workspace it points
-- at, so they are one logical change.

create table workspaces (
  id         uuid primary key default gen_random_uuid(),
  name       text        not null,
  slug       citext      not null unique,
  -- restrict, not cascade: deleting a user must not silently take a whole workspace — and every
  -- project, task and comment inside it — with them. This makes the delete fail loudly instead.
  owner_id   uuid        not null references users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Postgres does not index foreign keys for you. This one is needed twice over: "workspaces I own"
-- is a real query, and the `on delete restrict` check above has to scan this column every time
-- anyone deletes a user.
create index idx_workspaces_owner_id on workspaces (owner_id);

create trigger workspaces_set_updated_at
  before update on workspaces
  for each row execute function set_updated_at();

-- The load-bearing table of this domain. Permission is not a column on the user — it is a *row*
-- joining a user to a workspace. "May this user edit this task?" is therefore a join
-- (task -> project -> workspace -> membership), which is why ownership checks live in the service
-- layer where a database read is available, and not in `authorize` middleware.
create table workspace_members (
  workspace_id uuid        not null references workspaces (id) on delete cascade,
  user_id      uuid        not null references users (id)      on delete cascade,
  role         text        not null check (role in ('owner', 'admin', 'member', 'viewer')),
  created_at   timestamptz not null default now(),

  -- No surrogate `id`. The natural key *is* the pair, and this primary key is what makes "a user
  -- cannot be added to a workspace twice" true in the database rather than hopeful in a service.
  -- The cost: nothing else can reference a membership row. If that need appears, add an id then.
  primary key (workspace_id, user_id)
);

-- The primary key's index is sorted by (workspace_id, user_id), so it answers "who is in this
-- workspace?" but *not* "which workspaces is this user in?" — a composite index only helps queries
-- that constrain its leading column, the way a phone book sorted by surname is useless for finding
-- everyone named Ada. The second question needs its own index.
create index idx_workspace_members_user_id on workspace_members (user_id);
