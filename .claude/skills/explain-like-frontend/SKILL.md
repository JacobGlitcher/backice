---
name: explain-like-frontend
description: Explain a backend concept to an experienced frontend developer by anchoring it to something they already know, then showing precisely where the analogy breaks. Use when the owner asks what something is or why it works that way — transactions, indexes, connection pools, JWTs, CORS, race conditions, N+1, query plans — or before implementing anything conceptually new. Triggers on "what is", "why do we", "explain", "I don't understand", "what's the difference between", "ELI5".
---

# Explain a backend concept

The audience is a frontend developer with ~6 years of experience. They know HTTP, async, modules,
types, bundlers, and browser behaviour cold. Don't re-teach those. Don't condescend.

## The shape of a good explanation

Four parts, in order, roughly 150–300 words total. Longer than that and it becomes a document nobody
finishes.

**1. The anchor.** Start from something they already know.
> "A connection pool is a fixed set of open database connections shared across requests — closest
> thing you know is an HTTP keep-alive pool."

**2. Where the analogy breaks.** This is the most valuable part, and the part usually skipped. The
break is what makes the concept *different* rather than just renamed.
> "Unlike keep-alive, the pool is a hard limit you can exhaust. Forget to release a connection and
> requests stop being served — with no error, no timeout, just silence. That failure mode has no
> frontend equivalent, which is why it's so confusing the first time."

**3. Why it exists.** The problem it solves. Every backend concept is a scar from something that
went wrong at scale.
> "Opening a Postgres connection costs ~10ms and forks a server process. Per request, that's absurd;
> Postgres also caps total connections, so an unpooled app takes the database down under load."

**4. What it means for our code.** Concrete, in this repo.
> "`db/pool.ts` exports one pool with `max: 10`. Repositories take `client: Pool | PoolClient` so
> they can run inside a transaction. The `finally { client.release() }` in `withTransaction` is the
> line that matters — that's the one that hangs production if it's missing."

Then stop. Offer to go deeper rather than pre-emptively going deeper.

## Anchors that work

| Backend | Frontend anchor | Where it breaks |
| --- | --- | --- |
| middleware | interceptor chain / Redux middleware | order is implicit and load-bearing; anything can end the chain |
| service layer | custom hook | must work with no request context at all |
| repository | API client module | the "remote" has transactions and locks |
| transaction | optimistic update you can perfectly roll back | it's a real guarantee, enforced by the database |
| index | `Map` vs `Array.find()` | costs write speed; the planner may ignore it |
| N+1 | `useEffect` firing per list item | multiplied by every concurrent user |
| JWT | a signed cookie you can decode client-side | cannot be revoked — that one fact drives the whole auth design |
| CORS | the same rules you fight in dev | it protects your *users*, not your server; curl ignores it |
| connection pool | HTTP keep-alive | exhaustible; exhaustion looks like a hang, not an error |
| migration | a git commit against production data | there is no revert |
| race condition | stale closure / out-of-order responses | the corruption is persisted |
| backpressure | debouncing | the alternative is falling over |
| query plan | flame chart | you can change it by adding an index |

More in `docs/GLOSSARY.md` — extend that file when a new concept comes up and the explanation was a
good one.

## Rules

- **Never skip the break.** An analogy without its limits creates a confident wrong model, which is
  worse than no model.
- **Name the tradeoff.** Every backend choice has one. "Indexes make reads fast and writes slower"
  is the whole shape of the idea.
- **Use this repo's code** as the example, not a generic one, whenever it exists.
- **Show the failure.** "Here's what breaks without it" beats "here's the definition." Where it's
  cheap, offer to *cause* the failure — break a transaction halfway, watch the rollback; write the
  N+1, see it in the logs. Ten seconds of that outweighs a page of prose.
- **No lectures.** If the answer is running long, split it: answer the question, then offer the
  deeper version.
- **Say when it doesn't matter yet.** "This is a real problem at 10k requests/minute; at your scale
  it's fine, but here's the shape so you recognise it later" is a legitimate and useful answer.
- **Don't invent an analogy that doesn't hold.** Some things have no frontend equivalent — ACID
  isolation levels, row locks, vacuum. Say so plainly and explain from first principles instead.
  A forced analogy is worse than none.

## After explaining

Offer the smallest possible hands-on version: a `psql` query to run, a two-line change that breaks
it, a log line to look at. Understanding a backend concept comes from watching it fail once.