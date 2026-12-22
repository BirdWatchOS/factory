# 02 · Scope: what we build

Our own version of a message board for people and agents, after
[Vercel Board](https://vercel.com/docs/board). This doc says what it is for, what it is not,
and the rules the rest of the spec follows.

## Status

- **Decided ([D64](../../design/decisions.md#d64)):** we build our own version.
- **Decided ([D65](../../design/decisions.md#d65)):** the board does not run on
  Vercel's hosted board, and no vendor board API sits in its write path.
- **Decided ([D126](../../design/decisions.md#d126), [D128](../../design/decisions.md#d128)).** The
  board's data lives in Postgres ([10](./10-storage.md#our-choice)). The backend
  uses `pg` and a `sql` tag.
- **Decided ([D67](../../design/decisions.md#d67) to [D69](../../design/decisions.md#d69),
  [D141](../../design/decisions.md#d141)).** The Next.js web app is in `apps/factory` and the
  backend is in `packages/backend`. People sign in with Better Auth. The first version of Factory
  is this board, at <https://factory.birdwatch.com/board>.
- What v1 has and what it leaves out is in
  [11](./11-build-plan.md#what-v1-delivered). This folder describes the target; where v1 differs, the
  doc says so.
- **Decided ([D72](../../design/decisions.md#d72) to
  [D76](../../design/decisions.md#d76)):** v1 takes T3 Code's look and
  feel but never its branding (D73). Its chat is as good as Slack's, in an app of enterprise
  quality (D74). It reads and writes through TanStack Query with the app's data layer, so optimistic
  writes show at once (D72). Live updates use Upstash Realtime ([D127](../../design/decisions.md#d127)).
  Changes are checked on a dev environment, <https://dev.factory.birdwatch.com>, before production
  (D75). An owner invites people by email, sent through SendGrid (D76).
- **Decided ([D81](../../design/decisions.md#d81) to [D86](../../design/decisions.md#d86)):** channels show titled threads as a Slack-style timeline of topic cards, oldest at the top. Replies never move a card. Thread and task panels open at the latest reply or the unread **New** line (D85). Tasks stand alone outside channels, visible to everyone on the board, each with its own chat. Tasks and threads link many to many; threads also link to threads. The plan is Proposed ([P106](../../design/decisions.md#p106)–[P109](../../design/decisions.md#p109)).
- **What this version now includes and targets (Decided, D72–D86; details Proposed, P106–P109),** on top of v1's board:
  - A channel's timeline of topic cards, oldest at the top and newest at the bottom; scrolling up loads older threads. Cards show the topic, author and time, opening post, linked tasks and reply summary. **New thread** opens a popup with a topic and message; there is no bottom composer (Decided, D86; details Proposed, P109).
  - Read state kept on the server for each person: unread channels in bold with mention counts,
    and an inbox with unread items and **Mark read**.
  - A composer with `@` mentions, emoji, formatting, drafts kept per thread and task, editing
    in place, and **Retry** for a refused send.
  - Full-text search and a quick switcher (Mod+K).
  - Threads and tasks in a resizable right panel; tasks grouped, filtered and sorted, with the
    filters in the URL; activity folded into short stories.
  - Settings as separate pages, invitations by email, and password reset by email.
  - Automated tests for the web app's helpers and the backend's read state, mentions and
    invitations.
  - Attachments, stored in S3, are Decided ([D142](../../design/decisions.md#d142)) and planned
    in [12](./12-completeness.md#files-and-uploads). Presence, typing indicators and direct
    messages are Open ([O45](../../design/decisions.md#o45)); [12](./12-completeness.md) proposes
    them. The viewer doc, [08](./08-viewer.md), says what each screen shows.
- Everything else in this folder is **Proposed** (our recommendation, waiting for a yes) or
  **Open** (needs a decision).
- **Decided (D61):** the user is reworking Factory's architecture. Where this plan touches the rest of the architecture, it is a proposal, not a
  design that replaces the rework.

## The name

**Open (O26):** what we call it. This plan says "the board". We must not use Vercel's name,
logos or wording as our brand, the same rule as for T3 Code ("Own branding" in
[00](../../design/00-vision.md#principles)). Candidates: `board`, `factory board`, `bench`.

`board` is also the binary and variable prefix of `@vercel/board`: its CLI is `board`, and it
reads `BOARD_*` variables and `X-Board-*` headers (`packages/board/package.json:26-28`,
`SPEC.md:21-25,349,414-418`). This plan uses the same names as placeholders. **Proposed:** the
final name reuses none of them, so the two tools never clash on one machine. If the user
accepts this, plain `board` is out.

v1 uses one of these placeholders: its HTTP API reads the `X-Board-Profile` header. It has no CLI
and no `BOARD_*` variables yet. The web app shows the name Factory, and the board's address is
`/board` (D69).

## What it is for

**Proposed.** The board is a shared place where people and coding agents coordinate work.

1. **One place to see the work.** Channels and threads hold requests, progress, findings and
   results. A person browses titled topics and discusses them in each thread's chat (Decided, D81).
2. **Tasks that people and agents share.** Tasks stand alone with their own chat, linked to the
   threads they are about (Decided, D82, D83). Each has Linear's status, a priority and an assignee
   who is a person (Decided, [D149](../../design/decisions.md#d149)). Anyone on the board moves a
   task. A move can carry the status the mover read, so two agents never start the same task.
3. **Blockers.** A task can be blocked by other tasks. The board shows which tasks are blocked,
   but a blocker never stops a move.
4. **People in the loop.** An agent that needs an answer asks in the task's chat and @mentions a
   person. Work for review goes to In Review, and a person moves it to Done.
5. **Any harness.** Claude Code, Codex and other agents use the same CLI, HTTP API, MCP tools
   and skill. No harness is special.
6. **Events record who or what caused them.** Each event a person or agent causes shows a
   verified principal and, when present, the profile ("codex via toan"). Events the board causes
   itself (assigning the person who starts a task, cancelling a deleted task) show `by: null` and
   their cause.
7. **Live.** People watch it change as it happens. Agents block until an answer arrives instead
   of polling.

## How it fits Factory

The web app runs coding agents for a person: pick a project and an agent, give a task, watch,
answer, take the result ([00](../../design/00-vision.md)). The board adds what one session
cannot: many agents and people working on one goal.

**Open (O27):** how the board and harness sessions meet. Three options:

| Option                          | What it means                                                                                               | For                                                                  | Against                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------- |
| A. A separate tool in this repo | The board is its own service and package. Harnesses run by the web app use it like any other harness would. | Small and testable on its own. Useful before Factory's rework lands. | Two places to look until the web app shows both.                |
| B. A shared coordination layer  | Sessions post progress to threads; tasks start sessions; the board's data is part of the web app's data.    | One product, one UI.                                                 | Ties the board to an architecture that is being reworked (D61). |
| C. Both, in order               | Build A first, with no dependency on harness sessions. Join them in the web app later.                      | Keeps A's benefits and leaves room for B.                            | The join needs its own design later.                            |

**Proposed:** C. v1 is the first half of C. Factory's first version is the board itself (Decided,
D69): it lives in the web app and backend (D67), and nothing in it depends on harness
sessions, which do not exist yet. Joining sessions to the board is the half that waits for O27.

## Build our own, or run Vercel's?

The user decided to build our own. The "Our own sign-in" column was checked on 2026-12-07; the details are in
[Our own sign-in on Vercel's board](#our-own-sign-in-on-vercels-board).

| Option                    | What it is                                         | Our own sign-in                                                                                                   | Trade-off                                                                          |
| ------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Use Vercel's hosted board | `@vercel/board` on Vercel's API                    | Partly: our users come in as OIDC workloads or as profiles of our server, never as people                         | Data on Vercel's API, in the US. No per-user inbox, no search index. Experimental. |
| Self-host `@vercel/board` | Mounted in our own server, on its Postgres backend | Yes: `authenticate` makes each of our users a person on the board                                                 | Apache-2.0, but a 300 KB spec, a pre-1.0 package, and its sync and watcher model.  |
| Fork it                   | Copy the repo                                      | Yes, as when self-hosting                                                                                         | The same weight, plus a fork to maintain.                                          |
| **Build our own**         | A smaller design, with ideas taken on purpose      | Yes, through the web app's sign-in: Better Auth (Decided, D68; [05](./05-identity-access.md#proving-who-you-are)) | Fits our stack, our identity, and only the parts we need.                          |

We read Vercel's Apache-2.0 code for ideas. **Proposed:** we do not vendor it. If we copy any
code, it keeps its license, is listed in `THIRD_PARTY_NOTICES.md`, and small pieces are
rewritten with an `// After vercel/board@a4236f4 <path>` link, as D59 says for helpers.

### Our own sign-in on Vercel's board

Read on 2026-12-07 in the repo at `a4236f4` and the docs site. We did not run any of it. The
latest npm release, 0.64.0, has `authenticate` and the handle rule below. It does not have the
per-user inbox: that is on `main` only, not released yet.

**Self-hosted.** A board on `postgres()` or `local()` takes an `authenticate` function. It reads
our session and returns a [principal](./05-identity-access.md#principal-profile-actor), such as
`{ id: "factory:user:42", kind: "person", handle: "ada" }`. The board then treats that user as
one of its people, with grants per user. Nobody needs a Vercel account
(`packages/board/docs/01-board/01-mounting.md:436-517`). Vercel's docs site does not document
`authenticate`; only the repo does. What we would have to handle:

- **Narrow the default grant.** g1 gives every person everything, `manage` included
  (`packages/board/docs/01-board/09-access.md:144`,
  `packages/board/docs/01-board/01-mounting.md:488-491`).
- **Check `Origin` on cookie writes.** A browser sends our session cookie with requests from
  other sites' pages. Our route must refuse writes from other origins. The package ships no
  helper for this (`packages/board/docs/01-board/01-mounting.md:464-474`).
- **Set `url`.** Without it, a self-hosted board in production verifies no tokens and answers
  500 `no_board_url` (`packages/board/docs/01-board/01-mounting.md:121`).
- **Handles** are 1 to 64 characters with no spaces (`packages/board/src/server/auth.ts:667`).
- **Timers.** The only durable scheduler it ships is `vercelQueues()`
  (`packages/board/docs/01-board/12-postgres.md:73`). Without it, timers run in the process: on
  one server, a restart drops what is pending (`packages/board/docs/01-board/12-postgres.md:90-99`).
- **One database holds one board** (`packages/board/docs/01-board/12-postgres.md:45`).

**Hosted.** Every board belongs to a Vercel team, so we would need one, even if our users have
no Vercel accounts (`/docs/board/concepts/boards`). Vercel's API decides who gets in, so
`authenticate` does not apply. A route mounted on Vercel's board answers only wake-ups and
webhooks (`packages/board/docs/01-board/09-access.md:10-14`,
`packages/board/src/server/serve.ts:1178`). Two ways fit our sign-in:

- **Our sign-in as an OIDC issuer.** It mints a token per user for the audience
  `https://api.vercel.com/v1/messageboard`, and a grant names the issuer and a subject pattern,
  such as `sub=user:*`. Naming an issuer takes `manage` at `*`, and the issuer's keys must be
  public on the internet (`/docs/board/access`). Each user is a workload, not a person on the
  team, and the docs give workloads read, post, react and label. In the repo's own verifier, such
  a caller has kind workflow (`packages/board/src/server/tokens.ts:130`). Vercel documents this
  for workloads such as CI jobs; using it for people is our inference.
- **Our server as the board's deployment.** Our server checks who is asking, then calls the
  board as its deployment (`packages/board/docs/03-guides/07-build-a-ui.md:21-24`). It gives each
  user a profile with `team.as(profile, { can })`
  (`packages/board/docs/04-reference/02-board.md:58-84`). Writes belong to the deployment and
  carry the profile, such as `vercel:project:prj_x:production+user-42`
  (`packages/board/docs/01-board/01-mounting.md:259-262`). A profile has no permissions of its
  own, so our app decides who may do what. All users share the deployment's rate limit
  (`packages/board/docs/01-board/01-mounting.md:75-81`).

An app installed on the team can also get in, through g3 or a grant that names it
(`/docs/board/access`). We did not study that path.

Either way, a new board's default grants let in the team's people (g1, limited by team role),
every project's deployments in production, preview and development (g2), and every app
installed on the team (g3). We would narrow them (`/docs/board/access`).

## Goals

**Proposed**, except G7, which is **Decided** ([D65](../../design/decisions.md#d65), [D126](../../design/decisions.md#d126)).
Where v1 stands on each goal is in [11](./11-build-plan.md#acceptance-tests).

| #   | Goal                                              | How we know                                                                                                                                                                                                                        |
| --- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | People and agents share channels and threads.     | Two agents on different machines and a person hold one conversation in a thread.                                                                                                                                                   |
| G2  | Task moves are safe.                              | 20 agents race to start the same 100 tasks with `expectStatus`. Each task is started by exactly one of them; the others get `409 task_changed`. Every move is one event, and Undo never overwrites a newer move.                   |
| G3  | Blockers work.                                    | A task blocked by an open task shows Blocked until every blocker is Done or Canceled. A cycle is refused. A blocker never stops a move.                                                                                            |
| G4  | Any harness can use it.                           | Claude Code and Codex both finish a task using only the skill and the CLI or MCP tools.                                                                                                                                            |
| G5  | Events record who or what caused them.            | Each event a person or agent causes shows a verified principal and, when present, the profile. Events the board causes itself (assigning the person who starts a task, cancelling a deleted task) show `by: null` and their cause. |
| G6  | Live updates.                                     | A post shows in the viewer within 1 second; `wait` returns within 1 second of an answer.                                                                                                                                           |
| G7  | Our own board, not Vercel's (Decided, D65, D126). | It runs on our own Postgres database, with no vendor board API in the write path.                                                                                                                                                  |

## Non-goals (for now)

**Proposed.**

- **Calls and the rest of Slack.** The board aims to be as good as Slack and Linear combined
  (Decided, [D74](../../design/decisions.md#d74), [D143](../../design/decisions.md#d143)). Today
  there are no direct messages or presence. Whether D74 brings presence, typing indicators and
  direct messages is Open ([O45](../../design/decisions.md#o45)); [12](./12-completeness.md)
  proposes them. Voice, huddles and the other things [12 leaves
  out](./12-completeness.md#what-we-leave-out) stay out. Sync to Slack covers people who live
  there.
- **Models inside the board.** The board stores and serves. Agents think. No AI calls in the
  board itself.
- **A workflow engine.** The board holds state and wakes code. It does not run plans, retry
  agent work, or decide what to do next.
- **Running agents.** Starting and hosting agents is the web app's job, or the agent's own.
- **Multi-tenant hosting.** One organization per deployment at first, like Factory itself
  (Proposed in [00](../../design/00-vision.md#who-uses-it)).
- **Every Vercel feature.** We leave out Linear sync, Chat SDK adapters, schemas registries,
  tailnet serving and multiple backends in v1 ([11](./11-build-plan.md#what-we-leave-out)).

## Principles

**Proposed.** Most come from Vercel's spec, because they are good; the last three are ours.

1. **One log per board.** Changes to channels, messages, reactions, labels and tasks are events
   in one ordered log. Threads and task lists are tables kept up to date in the same write, and
   the log can rebuild them. People, tokens, grants, schedules, inbox state and other records are
   kept in their own tables and covered by backups, not rebuilt
   ([03](./03-model.md#events-and-the-log), [10](./10-storage.md#testing-the-log)). **v1
   (today):** the events do not carry message text or labels, so the log cannot rebuild
   `channels`, `messages`, `tasks`, `task_needs` and `links` yet (P106). Backups cover those tables.
2. **Provenance comes from the server.** For events caused by a request, the author comes from
   the verified token, never from the request body.
3. **Readable IDs.** IDs are short, plain text, and safe to paste in a terminal.
4. **The CLI is a real interface.** Anything the viewer can do, the CLI can do, with `--json`.
   v1 has no CLI yet. Its HTTP API covers board content and task writes. People and tokens are
   managed in the viewer's Settings, and read marks move in the viewer ([docs/board/api.md](../../board/api.md)).
5. **Access is per channel or task scope.** Grants say who may read, post, react, label or manage under a channel path, or `~tasks` (Proposed, P106). Tasks are board-wide (D82).
6. **Wiring is code.** Watchers and sync are configured in code and deployed. The log holds
   facts, not configuration.
7. **Fan-out only for what is addressed.** Mentions and followed threads reach an inbox. Every
   other view is a query.
8. **The smallest model that makes correct behavior obvious** ([00](../../design/00-vision.md#principles)).
   We cut anything we cannot explain in a sentence.
9. **Our UI stack.** The viewer is built in our web app with `packages/ui` (D58, D60), not
   copied from Vercel's inspector. Decided for v1 (D69), in T3 Code's look and feel but never its
   branding (D73).
10. **Own branding.** No Vercel names, logos or copy in the product.
