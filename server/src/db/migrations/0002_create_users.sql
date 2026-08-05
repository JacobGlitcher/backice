-- Rollback:
--   drop trigger if exists users_set_updated_at on users;
--   drop table if exists users;
--   drop function if exists set_updated_at();

-- Shared infrastructure, created here because `users` is the first table that needs it.
--
-- LEARNING: `updated_at timestamptz not null default now()` looks like it keeps itself current.
-- It does not — a DEFAULT is only consulted on INSERT. Without this trigger, `updated_at` would
-- record the creation time forever and quietly lie to every cache and sync client that trusts it.
-- The alternative is writing `set updated_at = now()` in every single UPDATE statement, which
-- works right up until the one place someone forgets.
create or replace function set_updated_at() returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create table users (
  id            uuid primary key default gen_random_uuid(),
  -- citext: "Ada@Example.com" and "ada@example.com" are one account. The unique constraint is
  -- what actually enforces it — two concurrent registrations can both pass an application-level
  -- "does this email exist?" check, and only the unique index is atomic enough to stop the second.
  email         citext      not null unique,
  name          text        not null,
  password_hash text        not null,
  -- This is the *platform* role, not the workspace role. Workspace permissions live on
  -- workspace_members (see 0003) — that separation is the whole point of the domain. 'admin' here
  -- means "operator of this installation", and is not granted through any endpoint.
  role          text        not null default 'user' check (role in ('user', 'admin')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create trigger users_set_updated_at
  before update on users
  for each row execute function set_updated_at();
