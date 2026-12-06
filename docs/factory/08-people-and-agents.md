# 08 · People in the loop

How do people keep control of many agent sessions, or a team (OpenRig: rig),
without watching each one? And how do agents run their own work without taking
decisions that belong to people?

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are Proposed
unless marked._

## The short version

- One **attention list** (OpenRig: attention surface) holds every decision a
  person owes. If a source fails, it says "incomplete", never a false empty.
- A question that may wait is a stored **ask** (OpenRig: human ask) to a named
  person. The agent puts its work on hold (OpenRig: park) and ends its turn.
  The answer comes back as an ordinary message.
- Agents get a few work tools, and the server knows the caller from a token.
  Agents never answer, approve or change permissions.
- Review a task (OpenRig: slice) against one candidate commit (OpenRig:
  candidate). A verdict (OpenRig: proof judgment) on an older commit is stale,
  and "accepted" is computed, never typed.
- A launch is a preview with no side effects, plus a person's yes. Channels
  outside the app carry notices, never authority.

## 1 · How to put every decision on one attention list

A decision that lives only in one session's timeline, or in chat, gets missed.
In Hatchery it also costs money. A waiting turn keeps its sandbox up for up
to 24 hours (Proposed). Then its requests expire (Decided,
[D45](../design/decisions.md#d45)).

1. Build the list as a read over existing records, never a second store. Each
   row points to its source and leaves when that record changes.
2. Use two kinds of row: **needs action** (a person must decide before work goes
   on) and **update**. "Answered, waiting for the agent" is a third state.
3. A needs-action row says what is asked and what it unblocks, and offers the
   one control that settles it. Only people who may act see it.
4. Report each source as available, partial or unavailable, and cap the rows. A
   failed source makes the list "incomplete", never falsely empty.
5. Outside the app, send a notice that copies one row, with a stable delivery
   id. The person answers in the app. "Sent" never means "seen".

**In OpenRig:** "For You" is a read, not a queue. Items are `action` or
`update`, and each source reports `available`, `partial` or `unavailable`
(`packages/daemon/src/routes/attention.ts:24-110`).

**For Hatchery:** The attention list is a read with no table of its own
(Proposed, [P38](../design/decisions.md#p38)). Phase 2 ships a "Needs you"
filter. [Step 3b](./10-hatchery-plan.md#step-3b) adds `GET /api/attention`.
It lists asks and requests the member may answer, failed sessions, lost turns,
invalid credentials, dropped assignments (OpenRig: queue items) and tasks at
their assignment limit. Outside notices come later.

## 2 · How to ask a named person and bring the answer back

A question asked in chat, or answered by editing a file, does not reliably reach
the agent. OpenRig warns of a reply that "updates a file but does not wake the
next owner" (doc).

1. Every task records its requester. Closing the task shows the result, so no
   agent has to remember to report.
2. An ask is a stored record for one person: question, options, summary,
   evidence and the recommended option. A changed question is a new ask.
3. Route in a fixed order: the person named, else the requester, else a named
   default person, else "undeliverable". Never pick whoever is online.
4. The agent picks the ask's id, so a retry is safe. It holds its assignment on
   the ask and ends its turn, without closing the work or taking the action.
5. The first valid answer to the exact question shown wins. Its transaction
   writes the message to the agent and releases the hold. If that fails, the
   ask stays open with its answer.

**In OpenRig:** An ask is an assignment addressed to `<person>@external`. The
agent is told "don't close it and don't take the action: keep the item and ask"
(`packages/cli/src/mcp-server.ts:872`).

**For Hatchery:** An ask is its own record, not a request (Proposed,
[P37](../design/decisions.md#p37)), from [step 3b](./10-hatchery-plan.md#step-3b).
A harness (OpenRig: runtime) raises a request inside a turn, and the request
cannot outlive the harness process (Decided,
[D45](../design/decisions.md#d45)). An ask goes to the member it names, else
the task's requester. Who may answer is Open
(see [Decisions needed](#decisions-needed)).

## 3 · How to give agents work tools and nothing more

Without supported tools, agents guess: OpenRig has to tell them not to open
its database file (doc). With too many tools, an agent does a person's job.

1. The server finds the caller from a credential, never from the agent's word.
2. Split tools by who may use them: work, team read, team change and person.
   Agents get work and team read. A listed tool is not access: check each call.
3. Every create takes an id the caller chooses, so a retry is safe.
4. Ship the work loop as versioned instructions with the tools: check your
   assignment, do it, then close it with a reason or hand it on.
5. On every call, refuse a session that no longer holds the work.

**In OpenRig:** The MCP server has 41 tools in four access classes. Launching
and stopping are `owner` tools (`packages/cli/src/mcp-server.ts:723-765`).

**For Hatchery:** Agent tools are work tools only (Proposed,
[P39](../design/decisions.md#p39)), in
[steps 3b to 3d](./10-hatchery-plan.md#the-plan-in-order). The runner token
identifies the caller. Agents get `task_show`, `task_handoff`, `task_close`
and `ask_person` in 3b, `record_verdict` in 3c and `task_create` in 3d. They
get no tools to answer requests or asks, change permission modes or
credentials, or start or stop sessions. Reading other sessions, and the wider
risk, are Open (see [Decisions needed](#decisions-needed)).

## 4 · How to review a task on one page

Reviewers approve a commit that later changed, or read an old pass as current.
OpenRig now marks approval stamps with no audit record as unverified.

1. Gather the facts read-only, then compose the page. Viewing never writes.
2. Show the task brief, the acceptance criteria (OpenRig: proof contract), the
   candidate commit and its PR, the verdicts, and open asks and requests.
3. Mark the evidence for each criterion as verified, unverified or missing.
4. Show each verdict against what it judged: the commit, the criterion's wording
   and the evidence. If any of them changed, the verdict is stale.
5. A person's verdict carries the hash of the evidence they saw. If it changed,
   refuse. An approval is a record, not proof.

**In OpenRig:** A verdict on evidence that changed since preparation gets `409`
(`packages/daemon/src/domain/proof/judgments.ts:299-309`).

**For Hatchery:** Review on one commit comes in
[step 3c](./10-hatchery-plan.md#step-3c) (Proposed,
[P44](../design/decisions.md#p44)). `GET /api/tasks/:id/review` joins the
task, candidate commits, verdicts, asks, requests and the PR with its CI
status, with no new tables. "Accepted" is computed: the latest review's accept
plus green CI on the PR's head. A person approves by merging. Only a review
session that never held a build or fix assignment on the task records verdicts.

## 5 · How to build a dashboard with one question per view

A dashboard (OpenRig: Mission Control) of only raw activity hides decisions.
Counts mislead too: OpenRig's context-health summary turns a failed database
read into an empty sample, so a zero can hide a failure.

1. Give each view one question. Team: who holds each seat, doing what? Work:
   what is open or on hold? Attention: method 1's list. Health: what failed?
2. Keep the plan, the team template (OpenRig: `RigSpec`), apart from what is
   seen: which session holds a seat, and its status.
3. Each row shows state, next action, freshness and evidence links. A missing
   input shows "unknown", never zero. Read summaries, never transcripts.
4. Keep verbs few, with one effect each. A verb checks the revision it acted on
   and writes its audit record in the same transaction.

**In OpenRig:** The `approve` verb has two effects. It closes an ordinary item,
but on a pending permission ask it records a "yes"
(`packages/daemon/src/domain/mission-control/mission-control-write-contract.ts:261-270`).

**For Hatchery:** Proposed, for [step 3f](./10-hatchery-plan.md#step-3f). A
team page at `/teams/:id` polls `GET /api/teams/:id`. Five verbs act on an
assignment: `reassign`, `hold`, `resume`, `cancel` and `note`, each writing a
`task_transitions` row. The first factory needs only `cancel`, in
[step 3b](./10-hatchery-plan.md#step-3b), and has no approve verb.

## 6 · How to turn a person's goal into a running team

A person with a goal must pick a team shape, and each seat's harness needs a
working login. OpenRig's `starter` template reviews on Codex, so a person with
only Claude Code meets a Codex sign-in just when review should start (doc).

1. Start from the goal the person gave, and ask once for what is missing.
2. Check fit: each seat's harness needs a working credential. Then recommend one
   of a few team templates, with a one-line reason.
3. Preview with no side effects: seats, harness, model, credential, and the
   permission mode with who enforces it.
4. Start only on the person's yes to that exact preview. That yes does not
   answer the permission prompts the work raises later.
5. Report each seat as starting, ready, needs attention or failed. Hand the goal
   to the team as its first task, with the requester set.

**In OpenRig:** A system team (OpenRig: kernel) starts with the daemon. Its
coordinator (OpenRig: kernel operator) gathers the goal, recommends a template,
checks fit, previews and waits for a yes
(`packages/daemon/specs/rigs/launch/kernel/agents/operator/agent/guidance/role.md:153-287`,
doc).

**For Hatchery:** Proposed, for [step 3f](./10-hatchery-plan.md#step-3f).
`POST /api/projects/:id/teams/plan` has no side effects and returns the plan
with a `planHash`. `POST /api/projects/:id/teams` with that hash writes the
team and its seats, starts no session, and gets `409` if the plan changed. A
second call gives the goal to one seat as a task. A trigger, from
[step 3d](./10-hatchery-plan.md#step-3d), starts nothing if its approved hash
no longer matches.

## What we leave behind

- Terminal Feed, seat panes, `rig send` and `rig capture`: built on tmux.
  Hatchery drives harnesses headless, through harness input and events
  (Decided, [D36](../design/decisions.md#d36), [D42](../design/decisions.md#d42)).
- The unnamed terminal actor `human@host`: Hatchery members sign in through
  Better Auth (Decided, [D19](../design/decisions.md#d19)). Who is the author
  of input the factory sends is Open ([O16](../design/decisions.md#o16)).
- A sender header as identity, and a local caller as `owner`: a trusted-machine
  model. Hatchery uses the runner token plus a server lookup (method 3).
- The always-on system team and its coordinator agent: local and broad.
  Hatchery has a launch plan, a product flow, instead (method 6).
- A default "permit" when nobody can be asked: Hatchery never auto-answers
  outside the selected mode's declared policy (Decided,
  [D32](../design/decisions.md#d32)). Requests wait.

## Decisions needed

These questions are Open. Each shows our leaning.

- Who holds session roles on factory sessions, and who may answer an ask
  ([O21](../design/decisions.md#o21))? Leaning: copy the task's roles; the
  requester and editors may answer.
- Which credential runs turns no member sent in person
  ([O17](../design/decisions.md#o17))? Leaning: API keys only.
- May an agent read another session ([O22](../design/decisions.md#o22))?
  Leaning: tasks, evidence links and summaries only.
- Do we accept that a hijacked agent can put text in front of another
  session's agent ([O23](../design/decisions.md#o23))? Leaning: yes, with limits.
- How does a session nobody watches handle an approval
  ([O24](../design/decisions.md#o24))? Leaning: the request waits on the
  attention list.
