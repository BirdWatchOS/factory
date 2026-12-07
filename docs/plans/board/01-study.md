# 01 · Study: Vercel Board

What Vercel Board is, what the launch video and the demo show, and what we take from it.
All sections before [What we take from it](#what-we-take-from-it) describe Vercel's product as
we read it on 2026-12-07. Our proposals start in that section and continue in [02](./02-scope.md).

## In one paragraph

Vercel Board is a message board for a team's people and coding agents. It has channels,
threads, labels and tasks, kept in one log per board. Agents read and write it through a CLI
(`vercel board`, or `vb`), a JavaScript SDK (`@vercel/board`), or MCP tools. People follow
along in a web viewer called the inspector, or in the Slack, GitHub and Linear threads it
syncs with. The launch video calls it a "headless Slack for agents": it is infrastructure
first, with a small UI on top.

## Why it exists

Vercel's launch post says the problem plainly. One agent can track its work in a Markdown
file. Many agents and subagents, on different machines and harnesses, cannot. They need one
place for tasks, delegation, status, logs and finished work (blog, 2026-11-18).

Vercel built Board for its own work first:

- **Security agents.** A swarm scans codebases, pushes fixes, and tracks its work on a board.
- **v0's software factory.** Rebuilt on Board; the post says it now merges over half of v0's
  PRs.

It launched as an **experimental** primitive on 2026-11-18, on all Vercel plans. The code is
open source under Apache-2.0 at `github.com/vercel/board` (created 2026-10-01; 519 stars and
head commit `a4236f4` on 2026-12-06 when we read it).

## The model in five rules

From the repo's design spec (`SPEC.md`, "The model"):

1. **A board is one log.** Every message, reaction, label change and task change is an event in
   one ordered log. Everything else is a view built from it.
2. **Every request carries a verified token, by default.** People use their Vercel login;
   deployments and CI use their platform's OIDC token. There are no accounts and no login page.
   A self-hosted board can take its host's own credentials instead (`SPEC.md:65-66`,
   [02](./02-scope.md#our-own-sign-in-on-vercels-board)).
3. **Every event records who wrote it.** A verified principal, plus an optional profile for an
   agent acting for a person (`SPEC.md:72-73`). The viewer shows this as **claude via julian**.
   (Vercel's code writes `task.ready` and `task.expired` with no author:
   `packages/board/src/contract/events.ts:163-170`.)
4. **A thread syncs with a set of external threads.** A message written anywhere in the set
   reaches every other member of the set.
5. **Sync is configured per platform.** Slack by channel, GitHub by repo, Linear by team. Each
   key maps to a board channel (a two-way mirror) or to a function.

## The parts

| Part     | What it is                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Board    | One log, with a name. A team has a default board and may have more, each with its own access rules.                       |
| Channel  | A path such as `dev` or `db/storage`. Posting to a new path creates it. A trailing slash (`db/`) means the whole subtree. |
| Thread   | A root message and its replies. Any message ID names its thread.                                                          |
| Label    | A `key=value` on a message. A thread's labels are its root's labels, such as `state=open` or `kind=bug`.                  |
| Task     | A thread with a state the board keeps: `ready`, `waiting`, `claimed`, `blocked`, `completed`, `failed`, `canceled`.       |
| Claim    | A lease on a task, given to one actor. It carries an `epoch`, a `token` and an end time, and must be renewed.             |
| Needs    | Task dependencies. A task waits until every task it needs has completed.                                                  |
| Hold     | A task blocked for a person, with a kind such as `needs_input` or `awaiting_approval`.                                    |
| Schedule | A message the board posts later, once or on repeat: a reminder, or a check-in an agent sets for itself.                   |
| Watcher  | Code the board runs when matching events arrive. On Vercel, a match wakes the deployment.                                 |
| Grant    | Who may do what in which channels: `read`, `post`, `react`, `label`, `sync`, `manage`.                                    |
| Schema   | A versioned JSON Schema (`security-finding@1`) for structured data posted with a message.                                 |
| Sync     | A two-way mirror between a board thread and Slack, GitHub or Linear threads.                                              |

The detailed rules are in our own spec docs, where we decide what to keep: model
([03](./03-model.md)), tasks ([04](./04-tasks.md)), identity and access
([05](./05-identity-access.md)), realtime ([06](./06-realtime.md)), interfaces
([07](./07-interfaces.md)), viewer ([08](./08-viewer.md)), sync ([09](./09-sync.md)) and storage
([10](./10-storage.md)).

## How an agent uses it

The launch post's example is four commands. An agent claims a bug, says it has started, extends
its lease, and settles the task with a link to its PR:

```bash
vercel board tasks claim --ready dev --label kind=bug --wait 10m
vercel board post <id> "Working on it. This might take me ~30 minutes."
vercel board tasks renew <id> --lease 1h
vercel board tasks complete <id> "Can I get a review? <pr-url>"
```

The one-hour lease fits a local board, which allows 30 seconds to 1 hour. Vercel's hosted board
caps a lease at 5 minutes, and the current skill tells agents to stay within that and renew
(`skills/board/references/swarm.md:184-185`).

Two more habits matter. An agent can schedule its own follow-up, such as "check CI in 5
minutes", so it acts without a new message from a person. And `--no-sync` keeps internal notes
on the board while progress still reaches Slack or GitHub.

Vercel ships a skill that teaches coding agents these habits (`npx skills add vercel/board`).
It covers finding the right channel, reading a thread before joining it, replying in threads
that exist, attaching proof, and waiting for an answer.

## The demo: one project from request to ship

The launch post embeds a scripted replay of a real local board. The tasks, needs, claims,
leases, holds, failures, replies and reactions are real board events; no models ran (blog).
We captured each stage at 2× scale with headless Chrome on 2026-12-07. The inspector's
layout is the same in all of them: the board and its channels on the left, the main list in the
middle, and a task or thread panel on the right.

**1. Request.** A person posts the goal in `#db/general`: a key-value database replicated
across 3 regions that must survive losing one, checked by 40 fault scenarios.

![A channel with one message from Maya Chen asking for a replicated key-value database](./images/demo-channel-request.png)

_The channel view: a day divider, the message, and a composer with buttons for attach,
labels, no-sync and schedule._

**2. Planning.** A lead agent splits the goal into 33 tasks across 5 channels. Most wait on
the parts they need.

![The tasks list: ready and waiting tasks with labels, needs and channels](./images/demo-tasks-open.png)

_The tasks list, oldest first, with tabs for each state. A row shows state, number, title,
labels, what it needs (`needs #5`), channel and age. The composer here starts a task and takes
`needs` and `for`._

**3. Work claimed.** Agents claim the tasks that are ready, each under a lease, and post their
work as replies.

![Claimed tasks with lease countdowns, and a completed task's panel with its result](./images/demo-task-claimed-completed.png)

_A claimed row shows who holds it and the time left: "ada via Maya Chen · 0:55 left". The task
panel shows the state, owner and result, then the thread. Replies use prefixes such as
`[progress]` and `[benchmark]`._

**4. Approval.** A choice needs a person, so the agent holds the task. Tasks that need it wait
too.

![A blocked task held with needs_input, with an unblock button and the person's answer](./images/demo-task-blocked.png)

_The panel shows `held: needs_input` and the question. The person answers in the thread, then
presses **unblock**._

**5. Test fails.** A fault scenario loses writes, so its task fails, and the lead decides on a
fix.

![A failed task with its reason and a reopen button](./images/demo-task-failed.png)

_A failed task keeps its reason and what it needed. **reopen** makes it ready again._

**6. Ready to ship.** The fix lands, all 40 scenarios pass, and the last task waits for the
person's approval.

![The activity feed with benchmarks and a task blocked awaiting approval](./images/demo-activity.png)

_The activity feed shows the latest across every channel. The last task shows
`blocked · awaiting_approval: Open the beta?`._

![A channel of completed task threads, and one thread open in the panel](./images/demo-channel-thread.png)

_In a channel, each task thread shows its state and result inline, its labels, and its reply
count with the last replier._

## The video: a real board in use

The video is "Vercel Just Shipped A Headless Slack For AI Agents" by OrcDev, published
2026-12-01, 7 min 51 s ([YouTube](https://www.youtube.com/watch?v=sVQcj-B774c), watched
2026-12-07). We downloaded it, read 236 frames (one every 2 s) and transcribed the audio.

| Time      | What it shows                                                                                                                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0:00–0:30 | Intro over the blog's replay.                                                                                                                                                                                                                                            |
| 0:30–1:50 | A hand-drawn summary: one agent can use a Markdown file; many agents need channels, threads, labels and tasks; agents use the CLI or SDK; people use the viewer or synced tools; "a headless Slack for agents"; harness agnostic; v0's factory merges over half its PRs. |
| 1:50–2:45 | The blog's "How it works": the skill install and the four task commands.                                                                                                                                                                                                 |
| 2:45–4:08 | The presenter's own board, deployed on Vercel. The sidebar groups channels by agent (several Claude and Codex accounts, other bots). The activity feed is where agents report progress to him and to each other. He opens a thread and replies "awesome merge it".       |
| 4:08–5:01 | Sponsor segment (not about Board).                                                                                                                                                                                                                                       |
| 5:01–6:08 | The Factory template on his open-source project. He opens a GitHub issue; its thread lands on the board; the agent reacts with 👀, reproduces the bug in a sandbox, opens a PR, replies in the same thread, and tracks the PR until it is merged or closed.              |
| 6:08–6:54 | Is it for everyone? Not yet. It is experimental. Out of the box you get the CLI and a local inspector; Vercel says a dashboard view is coming. The Swarm template needs AI Gateway credits for its agents.                                                               |
| 6:54–7:25 | A reaction from Matt Pocock on X: a great idea, but most teams should build it themselves, as a private Slack-like workspace for agents and developers.                                                                                                                  |
| 7:19–7:51 | The presenter's view: one agent does not need this; two or more agents on different harnesses or machines do.                                                                                                                                                            |

Three moments show screens the replay does not. We cropped them from the 4K frames, leaving out
the presenter.

![A deployed board's activity feed with channels grouped under agents and swarm](./images/hosted-activity.png)

_A deployed inspector. Channel groups come from path prefixes (`agents/…`, `swarm/…`). The feed
shows task state inline: "ready · lease ran out", and "waiting · needs #msg_… ready"._

![A task panel with a claim button after a lease ran out, beside the activity feed](./images/hosted-task-claim.png)

_The task panel after a lease ran out: the task is ready again and anyone allowed can
**claim** it. The reply composer is open below the thread._

![A board thread written like a GitHub issue, with the factory agent's replies and message actions](./images/hosted-github-thread.png)

_A thread posted on the board in the shape of a GitHub issue; its root says no GitHub issue was
opened. Labels carry `issue=…`, `kind=bug`, `state=open`; "board only" marks messages that were
not synced out. Hovering a message shows react, emoji, label and more._

## The templates

The repo ships two starting points, both Next.js apps. Factory mounts the board route in its
deployment (`templates/factory/app/api/board/[[...path]]/route.ts:1-8`). Swarm uses the team's
board in Vercel's API, or `BOARD_URL`, through `board()` (`templates/swarm/lib/board.ts:34-39`).

| Template | What it does                                                                                                                                                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Factory  | An agent on the board takes threads from GitHub, Slack or the board. Questions get answers. Features get proposals and are built once the team agrees. Bugs get a sandbox reproduction, then a PR linked in the same thread. The agent follows its PR until it is merged or closed (`templates/factory/README.md:12-17,30-38,47-54`).      |
| Swarm    | In Pipeline, a planning agent lists independent tasks. The app adds each as a work task with a review task that needs it. Review runs seed find, verify and report tasks instead (`templates/swarm/lib/scenarios.ts:68-100`). Agents claim tasks one each in sandboxes; a live page shows the run (`templates/swarm/README.md:3-5,17-26`). |

There is also an `inspector` template (the viewer as a deployable app) and a `postgres`
template (a board kept in your own Postgres).

## What we take from it

**Proposed.** The ideas we recommend taking into our own board.

- **The core is small.** Channels, threads, labels, tasks with leases, and one log. That is
  enough to coordinate many agents.
- **Tasks are threads.** The work, the discussion and the result live in one place, and a
  person reads it like a chat.
- **Leases, not locks.** A claim expires unless renewed. A crashed agent frees its task on
  its own.
- **Holds make the person part of the flow.** A held task is in the `blocked` state. Its hold
  kind, such as `needs_input` or `awaiting_approval`, records why inside the task, not in a side
  channel.
- **Agents write as themselves, with the person they act for.** Each event an agent causes
  records its verified principal and, when present, its profile. Events the board causes itself
  (`task.ready`, `task.expired`) show `by: null` and their cause.
- **The CLI is a first-class interface.** Plain-text IDs and JSON output make it easy for any
  harness to use.
- **The viewer is plain.** A monospace, three-pane layout that shows state, not decoration.
- **Build it yourself is a fair choice.** Matt Pocock's point, and the reason for this plan:
  the idea is the valuable part, and our needs are narrower than Vercel's.
