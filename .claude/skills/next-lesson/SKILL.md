---
name: next-lesson
description: Start a study session — assess what's actually built, pick the next item from the roadmap, explain the concept, then hand over a scoped exercise for the owner to implement with review afterwards. Use at the start of a session, or when the owner asks what to learn or build next. Triggers on "what's next", "what should I learn", "start a session", "next milestone", "give me an exercise", "I have an hour".
---

# Next lesson

The goal of a session is not a finished feature — it's a concept understood well enough to use
unprompted. Optimise for that.

## 1. Assess reality (don't ask what's done, look)

```bash
ls server/src/modules/ 2>/dev/null
ls server/src/db/migrations/ 2>/dev/null
```

Read `docs/ROADMAP.md` and check `docs/DECISIONS.md` for anything still open. Compare what exists to
the milestone list, and find the first genuinely incomplete item. "Incomplete" includes: built but
untested, built but undocumented in `docs/API.md`, and built but the owner can't explain it.

## 2. Propose one thing

Offer a single next item with a one-line reason, plus one alternative if the owner would rather go
sideways than forward. Not a menu of six.

> "Milestone 2 is done except pagination. Next: add pagination + sorting to `GET /postings`. It
> teaches the offset/limit tradeoff, why `ORDER BY` can't be parameterized, and why you need an
> index on the sort column. ~45 minutes.
> Alternative, if you'd rather go deeper on SQL first: build the N+1 deliberately and fix it."

Scope to the time available. If the owner says "I have 30 minutes", pick something that finishes in
30 minutes — an abandoned half-feature teaches nothing and leaves the repo worse.

## 3. Explain before building

Use `explain-like-frontend` for the concept. Keep it to the four-part shape: anchor, where it breaks,
why it exists, what it means for our code. Then check understanding with **one** question that can't
be answered by pattern-matching:

> "Before we write it — why can't `ORDER BY $1` work, when `WHERE x = $1` does?"

If the answer is shaky, explain that piece again rather than proceeding. Building on a shaky concept
is how people end up with working code they can't maintain.

## 4. Decide who writes it

Default, and say it out loud:

- **First instance of a pattern** → the assistant builds it, narrating the decisions. The owner reads
  and asks questions.
- **Second instance of the same pattern** → **the owner builds it**, the assistant reviews with
  `review-backend`. This is where the learning actually happens; don't skip it out of momentum.
- **Debugging** → always the owner drives, with `debug-api` as the method. Watching someone else
  debug teaches nothing.

Ask once per session, not every message, and respect a "just build it" — sometimes the goal really
is to move.

When handing over an exercise, give: the goal, the acceptance criteria (including the tests that
must pass), the relevant doc sections, and explicitly what *not* to do. Not the solution.

> **Exercise: paginate `GET /api/v1/postings`**
> - `page`, `limit` (max 100), `sort` from an allowlist
> - Response uses the `{ data, pagination }` envelope from `docs/API.md`
> - Tests: defaults applied, `limit=101` → 400, page 2 returns different rows, `total` correct
> - Read: `docs/API.md` § Pagination, `write-sql` § Paginated list
> - Don't add a library. Don't allow a free-text `sort`.
> Ping me for `/review-backend` when tests pass.

## 5. Close the session

- Confirm tests pass and `docs/API.md` / `docs/DECISIONS.md` are updated.
- Tick the roadmap item if it's genuinely done.
- **Two or three sentences on what was learned** — the concept, not the code. This is the part worth
  remembering next week.
- Name the next thing, so starting up again is cheap.

## Keeping the difficulty right

- If the owner is finishing quickly and the review finds nothing: skip ahead, or add a constraint
  (do it in one query; make it safe under concurrency).
- If a session stalls: the concept underneath probably wasn't solid. Drop back a level rather than
  pushing through. Stalling on transactions usually means the connection/pool model isn't clear yet.
- Repetition without new concepts is a signal to move on. The fourth CRUD endpoint teaches nothing
  the third didn't.

## Don't

- Don't unlock a yellow/red tool early to make a lesson easier. The constraint is the curriculum.
- Don't build ahead of the roadmap because it's convenient.
- Don't write the exercise's solution while explaining it.
- Don't let a session end with failing tests or a half-applied migration.