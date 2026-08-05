-- Rollback:
--   drop table if exists refresh_tokens;

-- The actual session store. An access token is a signed claim the server does not remember, which
-- is why it cannot be revoked; this table is the part that *can* be, so "log out" has something to
-- act on.
create table refresh_tokens (
  id         uuid primary key default gen_random_uuid(),
  -- cascade: sessions are not history. Removing a user should not be blocked by their open logins.
  user_id    uuid        not null references users (id) on delete cascade,
  -- The SHA-256 of the token, never the token. Same reasoning as password hashing: a leaked
  -- database then contains no usable sessions. SHA-256 rather than argon2 is correct *here* — the
  -- token is 256 bits of random already, so there is no low-entropy secret to brute-force, and the
  -- lookup happens on every refresh.
  token_hash text        not null unique,
  expires_at timestamptz not null,
  -- Null while live. Set on logout, on rotation, and on every token in the family when a revoked
  -- one is presented again (which means it was stolen).
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- No index on token_hash: the unique constraint already built one, and every lookup is by hash.
-- This one is for "revoke every session for this user", which the reuse-detection path needs.
create index idx_refresh_tokens_user_id on refresh_tokens (user_id);
