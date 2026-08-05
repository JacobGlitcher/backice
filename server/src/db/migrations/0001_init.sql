-- Rollback: drop extension if exists citext;
--
-- Extensions only. Domain tables arrive in Milestone 1.
--
-- citext = case-insensitive text. Emails are compared case-insensitively in the real world
-- ("Ada@example.com" and "ada@example.com" are one account), and a citext column with a unique
-- constraint makes the *database* enforce that, rather than hoping every code path lowercases.
create extension if not exists citext;

-- gen_random_uuid() is built into PostgreSQL 13+, so pgcrypto is no longer needed for UUID keys.
