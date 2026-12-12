# 00 · Vision and principles

## What Factory is

Factory runs coding agents for you in the cloud. You open a web page, pick a
project and a coding agent, and give it a task. You watch it work, answer its
questions, approve its actions, and take the result (a diff, a branch, a pull
request).

## Why not just use T3 Code?

T3 Code is excellent, but it is built around a **long-lived local server**:
a Node process on your machine (or a box you own) that owns the harness
processes, the git checkout, a SQLite database and a WebSocket. Remote access
is added on top with relays and tunnels.

**Decided (D1, amended by D96 for `/code`):** we keep the ideas that do not depend
on the local-server shape, and we rebuild the rest. `/code` uses a verbatim copy
with our patches. See the [T3 Code study](./03-t3code-study.md) and
[the copy](../code/README.md).

**Proposed (P110):** run one such long-lived server per person, on a cloud machine we host. Its
plan was removed as unused on 2026-12-12 (Decided, D113); it is in git at commit `017b9b5`
([agent machines plan](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/README.md)).
**Decided (D96, settling O47):** T3 Code's server runs as it is, with our patches.

## Goals

1. **Web app first.** It is built with TanStack Start; mobile and desktop
   come later (Decided, D2, D14). Its first version is the board (Decided,
   D69). How it is served is Proposed: the first version renders on the
   server, on Vercel (P85, P89), not as the static SPA of P27. See the
   [web app design](./09-webapp.md#how-we-use-start-proposed).
2. **Live output.** People see text, tool calls and diffs as they happen,
   and can reconnect without losing anything. **(Proposed)**

## Non-goals (for now)

- Running agents on the user's own machine. (T3 Code already does that.)
- A terminal emulator, a built-in browser, voice input, or device mirroring.
  T3 Code has all of these. We may add some later.

## Principles

These come partly from T3 Code's own `AGENTS.md`, which we agree with.

1. **The smallest model that makes correct behavior obvious.** Do not keep
   machinery because it exists in T3 Code. Do not add machinery because it
   looks impressive.
2. **Copy from upstream on purpose.** Code we take from T3 Code is copied by a
   script, pinned to a commit, and diffable later. **(Decided, D7.)** See
   [upstream vendoring](./11-upstream-vendoring.md).
3. **Own branding.** T3 Code's MIT license covers code only. We never use the
   T3 name, logos or icons outside `/code`. **Decided (D97):** `/code` keeps
   T3 Code's name and look; the trademark question is **Open (O53)**.

## Who uses it

- **First:** our own organization, as an internal tool. **(Proposed)**
- **Later:** possibly other organizations. That raises the bar on auth,
  billing, quotas and abuse controls. **(Open, O10)**
