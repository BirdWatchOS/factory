# 03 · Moving work

How does a factory pass work between agents, and let it wait for days, without
losing it? A **task** (OpenRig: slice) is the piece of work. An **assignment**
(OpenRig: queue item) is one session's part of it: a build, a review or a fix.

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are Proposed
unless marked._

## The short version

- Save the work first. A work notice (OpenRig: wake) only points at it.
- End every assignment with a close-out (OpenRig: hot-potato closure) and one of
  six reasons. A `completed` turn is not finished work.
- Hand off in one transaction, fenced by the holding session's id.
- Let work wait only on a hold (OpenRig: park) that names what will end it.
- Watch by events, not a clock. Correct an agent once, then go to a person.

![State diagram of one assignment. It starts in_progress, held by one session, and can move to held and back. A close-out with a reason ends it as done, handed_off, declined, cancelled, replaced or failed. handed_off and replaced open the next assignment in the same transaction.](./images/assignment-lifecycle.png)
_One assignment from creation to close-out._

## 1 · How to keep the work apart from the notice

If the only record of a job is a message to an agent, the job dies with the
message. In OpenRig, a message to a busy Codex seat joins its running turn and
may redirect it.

1. Commit the task and its assignment first. The task holds a title, a task
   brief a cold reader can act on, and acceptance criteria.
2. Then send a work notice. It says only "you have an assignment; read it".
3. A message informs; it never assigns. Work moves only through assignments.
4. Keep four facts apart: saved (the row exists), delivered (the notice reached
   the harness), picked up (the session began work on the assignment) and finished (closed out). None
   stands in for another. An unknown value reads `unknown`.
5. Have the agent read its open assignment every turn. A lost notice then only
   delays the work.

**In OpenRig:** a work notice "isn't proof that the seat claimed or finished the
work: the row's state says that". See `docs/reference/seat-delivery.md:62-67`
(doc).

**For Hatchery:** Proposed for [step 3b](./10-hatchery-plan.md#step-3b). Tasks
and assignments are two Postgres tables ([P34](../design/decisions.md#p34)),
with `task_transitions` as the append-only audit record. A work notice is an
ordinary message with a `queued` turn, never a steer
([P36](../design/decisions.md#p36)).

## 2 · How to close out every assignment

Agents often go quiet without saying what happened. OpenRig's guide for the lead
(OpenRig: orchestrator) makes catching this the lead's main job. It warns that
covering for an agent "trains agents that violating the protocol is free".

1. Allow six reasons: `done`, `handed_off`, `declined`, `cancelled`, `replaced`
   and `failed`. `handed_off` and `replaced` name a target, `declined` needs a
   note, and `failed` means a person must look.
2. There is no "escalated". A session that needs a decision holds the assignment
   on an ask (method 5).
3. Enforce the list in the one write function all callers use, not a prompt. A
   close-out is not acceptance ([07](./07-delivery-process.md) method 3).
4. Check when a turn ends. If the session still holds an open assignment that is
   not on hold, and no turn is queued, the work went quiet.
5. If the turn broke, never re-prompt: part of the work may have run. Send it to
   a person.
6. Otherwise correct the agent once, naming the three ways out: close it out,
   hand it off or hold it. A second miss goes to a person.

**In OpenRig:** code refuses a `done` without a valid reason, and a handoff or
escalation without a target, on the path the CLI and HTTP share. See
`packages/daemon/src/domain/hot-potato-enforcer.ts:70-106`.

**For Hatchery:** Proposed for [step 3b](./10-hatchery-plan.md#step-3b)
([P36](../design/decisions.md#p36)). Database checks enforce the reasons. One
`packages/db` function closes assignments for members and agents.

A `completed` turn means the turn succeeded (Decided,
[D25](../design/decisions.md#d25)), not that the assignment is done. If the turn
leaves work open, the turn-end check sends one follow-up notice. A second miss
goes on the attention list ([P38](../design/decisions.md#p38)). So does a
`failed` or `lost` turn. No new automatic work notice goes to that session
until a member has looked.

## 3 · How to hand work off in one transaction

A handoff closes one assignment and creates the next. If the two commit apart, a
crash between them drops or doubles the work. OpenRig calls a closed assignment
that points at a missing successor its one forbidden result.

1. In one transaction: close the old assignment as `handed_off`, create the next
   one, record both transitions and stage the next work notice.
2. Call nothing outside the database inside it; read branch tips and check
   credentials first. Lock rows in a fixed order to avoid deadlocks.
3. Put what the next session needs in the task brief: the result wanted, the
   files that matter, the candidate commit, evidence so far and what to send
   back. Keep the handoff note short.
4. Let the caller choose the new id as the retry key. The same id with a
   different body is a conflict, never a success with a warning.

**In OpenRig:** a local handoff closes the old assignment, creates the next,
records the transitions and stages the notice in one transaction. See
`packages/daemon/src/domain/queue-repository.ts:4186-4350`.

**For Hatchery:** Proposed for [step 3b](./10-hatchery-plan.md#step-3b). One
Postgres database makes the whole handoff one transaction, notice included
([P36](../design/decisions.md#p36)). The outbox wakes the session after the
commit ([06](../design/06-orchestration.md)). Agent tools keep a receipt for
each caller-chosen id ([P39](../design/decisions.md#p39)). A handoff past the
task's assignment limit is refused, and the task goes on the attention list.

A fix returns to the build session: one branch, one PR
([P35](../design/decisions.md#p35)). A review gets a new session. It starts from
the default-branch tip (Decided, [D46](../design/decisions.md#d46)) and checks
out the candidate commit.

## 4 · How to fence work from a replaced session

Work can outlive the session doing it. If writes are checked by seat name,
cleanup for the old session can release the new one's work. The old session's
late calls can also close it.

1. Stamp the work with the holding session's identity, never a seat name. Never
   reuse an identity.
2. Make every later change by the holder a conditional update. It succeeds only
   while the stamp still matches.
3. On replacement, in one transaction, point the work at the new holder. Release
   the old holder's work by its identity, with a note: "check what was already
   done before repeating".
4. Stop the old session too. The stamp blocks its writes, not a push or an
   outside call.
5. With seats, only the seat's current session may claim the work.

**In OpenRig:** a successor reuses the seat name, so a claim stamps the holder's
own id, and release goes by that id. See
`packages/daemon/src/domain/queue-repository.ts:4826-4833`.

**For Hatchery:** Proposed for [step 3b](./10-hatchery-plan.md#step-3b). The
fence is the holding session's id, so no new counter is needed
([P36](../design/decisions.md#p36)). Agent tools refuse any other caller with
`409`, which a risk test must prove ([R12](./10-hatchery-plan.md#r12)).

The fence is not the lease `generation`. A session keeps its assignment across
activations, restores and context handoffs. Seats and claims come in
[step 3f](./10-hatchery-plan.md#step-3f) ([04](./04-keeping-work-alive.md)
method 5).

## 5 · How to let work wait: holds, reminders and watches

If waiting means "the agent went quiet", nobody can tell waiting from dropped. A
reminder (OpenRig: timer) fires once, and firing does not mean the condition is
met. In OpenRig, the coordinator (OpenRig: operator) may be replaced between a
fire and the re-arm. Its successor then inherits a watch with no live reminder.

1. A hold is a state on the row. It names what the assignment waits on: another
   assignment, an ask, an outside event or a time.
2. Every hold needs something that will end it: a reminder, a watch, or the
   thing it waits on. A hold that nothing will end is dropped work.
3. Keep at most one live reminder per assignment. A handoff passes it on.
4. When a reminder fires, re-read the row first. If it is still held, do one
   thing: tell the person, hold again or close out.
5. Closing an assignment releases everything held on it, in one transaction.
6. Prefer an outside event to a reminder: every check is a paid turn.

**In OpenRig:** a seat is stuck when it has stopped with open work or a hold
nothing will end. It is `indeterminate` when its activity is unknown. See
`packages/daemon/src/domain/parked-query.ts:150-210`.

**For Hatchery:** [Step 3b](./10-hatchery-plan.md#step-3b) brings holds on asks
first. An ask is its own record and may wait for days (Proposed,
[P37](../design/decisions.md#p37)). A request cannot: it ends with the harness
process (Decided, [D45](../design/decisions.md#d45)). The agent holds its
assignment on the ask and ends its turn.

Database checks refuse a hold that nothing will end. In
[step 3d](./10-hatchery-plan.md#step-3d), the every-minute recovery job fires
reminders and re-arms watches in one transaction. That closes OpenRig's gap.

## 6 · How to run a declared process over assignments

Passing repeated stages on by hand drops stages. OpenRig's engine once skipped a
stage after a wait, because it inferred the current stage from history. It also
lets a run advance past an unanswered sign-off stage (OpenRig: human gate) with
only a warning.

1. A **process template** (OpenRig: workflow spec) is versioned data: stages,
   who does each (a seat or an agent template, never a harness), allowed stage
   results and an assignment limit. Check it before use.
2. A process run pins one version. Each open stage is one stage assignment that
   stores its stage. Never infer the stage from history.
3. Advance only through the engine, in one transaction that bumps the run's
   revision. Guard every path that can close a stage assignment.
4. The engine checks only mechanics; people and agents judge the work. A
   sign-off stage is held on an ask, and only a person's answer passes it.

**In OpenRig:** each advance is one transaction guarded by a run version, and a
run that hits its assignment limit ends `failed`. See
`docs/as-built/architecture/workflow-runtime.md:41-101,120-180` (doc).

**For Hatchery:** Proposed for [step 3g](./10-hatchery-plan.md#step-3g), the
last step ([P33](../design/decisions.md#p33)). It comes only after the same
stages have run by hand several times, most likely for releases
([07](./07-delivery-process.md) method 1). Process state lives in Postgres, not
in one long Vercel Workflow run ([06](../design/06-orchestration.md)). The
shared close function refuses, never warns, when a stage assignment closes
outside an advance.

## What we leave behind

- Terminal delivery guards and `rig send --wait-for-idle`: they work around
  tmux. Our harnesses are headless, and the turn queue already waits.
- Intake (OpenRig: inbox), team chat and messages to all seats: conversation is
  not assignment.
- Scheduled checks (OpenRig: watchdog) that prompt a lead agent on a clock: a
  person leads, and the turn-end check and recovery job do the checks.
- Default seat (OpenRig: default receiver): every question reaches a named
  person ([08](./08-people-and-agents.md) method 2).
- A dashboard (OpenRig: Mission Control) where anyone may settle another
  person's ask: Hatchery checks session roles and records who acted.

## Decisions needed

Chapter 10 lists [all open questions](./10-hatchery-plan.md#open-questions).

- **Who is the author of input the factory sends?**
  ([O16](../design/decisions.md#o16)) Leaning: the task's creator. That widens
  who sends harness input ([D42](../design/decisions.md#d42)).
- **Which credential runs turns no member sent in person?**
  ([O17](../design/decisions.md#o17)) Leaning: API keys only.
- **May a session start from a commit other than the default-branch tip?**
  ([O18](../design/decisions.md#o18)) Leaning: no. Keep the rule that a session
  starts from that tip ([D46](../design/decisions.md#d46)).
- **Who holds session roles on factory sessions, and who may answer an ask?**
  ([O21](../design/decisions.md#o21)) Leaning: copy the task's roles.
- **May an agent read another session?** ([O22](../design/decisions.md#o22))
  Leaning: tasks, evidence links and summaries only.
- **Do we accept that a handoff note or `task_create` lets a hijacked agent put
  text before another agent?** ([O23](../design/decisions.md#o23)) Leaning: yes,
  with the text marked untrusted.
- **How does a session nobody watches handle an approval?**
  ([O24](../design/decisions.md#o24)) Leaning: the request waits on the
  attention list.
