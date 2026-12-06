# 07 · From idea to merged change

How does a factory turn a person's idea into a checked, reviewed and merged
change, with no more process than the work needs?

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are
Proposed unless marked._

## The short version

- **Start light.** One build session and one independent review session per
  task (OpenRig: slice). Only a person raises the rigour.
- **Work is a record before it is a message.** Each assignment (OpenRig:
  queue item) closes with a reason. A message only points at the record.
- **Put the whole design in the task brief (OpenRig: brief).** Leave the
  "how" to the builder.
- **Judge one exact commit.** "Accepted" means an accept and green CI on the
  same commit. It is computed, never typed.
- **A session that built or fixed the work cannot review it.** A person merges.

## The delivery loop at a glance

![Flowchart of the delivery loop. An idea becomes a task, through a product pass for larger goals. A build session pushes a candidate commit. A new review session records a verdict on that commit. A reject or red CI sends a fix assignment back to the same build session, until the assignment limit. An accept with green CI on the same commit lets a person merge the PR, and the task closes with a delivery result. A side box shows a later delivery batch with an integrator.](./images/delivery-flow.png)

_The first factory's loop (Proposed, [steps 3b and 3c](./10-hatchery-plan.md#the-plan-in-order))._
_The right box is later._

## Who does the work: OpenRig's teams

OpenRig lists six teams (OpenRig: rigs) in `README.md:352-367` (doc).
Each seat (OpenRig: member) runs an agent template (OpenRig: AgentSpec) on a
harness (OpenRig: runtime).

| Team          | Seats (harness as shipped)                                                    | What it is for                                                                                   |
| ------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `starter`     | `dev.build` (Claude Code), `dev.review` (Codex)                               | One bounded change: a builder and an independent checker                                         |
| `workshop`    | `orch.lead`, `dev.build`, `dev.qa`, `dev.review`                              | Ongoing work in one repo. Not built in: a team export (OpenRig: RigBundle) from a pinned listing |
| `factory`     | lead, advisor, builder, QA, designer, two reviewers (below)                   | Sustained product work: ideas go to the advisor; the lead runs the team                          |
| `code-review` | `orch.lead`, `review.r1` (Claude Code), `review.r2` (Codex)                   | Two independent reviews that the lead combines                                                   |
| `research`    | `orch.lead`, `research.analyst` (Claude Code), `research.synthesizer` (Codex) | Deep research, turned into an actionable summary                                                 |
| `pm`          | `pm.lead` (Claude Code), `pm.researcher` (Codex), `dev.build` (Claude Code)   | An eight-step feature flow, outside research, mockups and prototypes                             |

The seven `factory` seats are in `packages/daemon/specs/rigs/launch/factory/rig.yaml:8-73`.
The quotes are from seat guidance (doc).

- **Lead** (Codex) hands out work, does not build, and checks at the source.
- **Advisor** (Claude Code) is the idea partner, so intent enters in full, once.
- **Builder** (Claude Code) holds the build context, so the "how" is its call.
- **QA** (Codex) compares promised with observed behaviour: "a green suite is
  not proof the user path works".
- **Designer** (Claude Code) settles flows, copy and states before the build,
  so the builder does not invent core behaviour.
- **Reviewer 1** (Claude Code) asks: does it hold and really run?
- **Reviewer 2** (Codex) asks: does each claim survive the source? "Two gates
  that ask the same question are one gate."

What the shapes teach (doc). Two seats are the entry point, "not a finished
factory or a maximum". Seats are capabilities, not steps: a team's structure
"does not select a pre-edit, QA, guard, review or lock gate". The lead
corrects an agent that dropped a handoff and does not "silently substitute"
by doing the work.

**For Hatchery:** A role is an agent template, from
[step 3a](./10-hatchery-plan.md#step-3a) (Proposed, [P43](../design/decisions.md#p43)).
The runner places it in the harness home, never in the workspace or a shared
`AGENTS.md`. In the first factory the lead and advisor are people. Builders
and reviewers are agents. Teams and seats wait for
[step 3f](./10-hatchery-plan.md#step-3f) (Proposed, [P33](../design/decisions.md#p33)).

## 1 · How to keep process as light as the work allows

Process grows because seats exist. OpenRig's guidance once asked for approval
before every edit, automatic milestone reviews and work to keep idle seats
busy. It had to strip them all out (doc).

1. Before work starts, agree on the result, the acceptance criteria (OpenRig:
   proof contract), what is out of scope, a limit and when to stop.
2. Pick one way to coordinate. By hand: one session, with a person close by.
   A task with assignments: when work must outlive a turn or pass between
   sessions. A process template (OpenRig: Workflow): only when the same stages
   repeat in a set order, as in releases.
3. Move to a heavier way only after the lighter one fails in a way you can
   name. Never create work to keep a seat busy.
4. A message informs. Only a handoff moves the work.
5. Only a person assigns full rigour, and only to named work. It adds plan
   and delivery sign-offs (OpenRig: locks) and evidence per criterion.
6. Pick the planning level (OpenRig: planning dial), 0 to 4, by what can go
   wrong, not by how important the work feels. Level 1, a written spec, is
   the default.

**In OpenRig:** the factory skill offers the three ways as alternatives, not
stages (`skills/_canonical/core/openrig-software-factory/SKILL.md:26-37`,
doc).

**For Hatchery:** Tasks with assignments come before teams (Proposed,
[P33](../design/decisions.md#p33)), in
[steps 3b and 3c](./10-hatchery-plan.md#the-plan-in-order). A handoff is one
Postgres transaction (Proposed, [P36](../design/decisions.md#p36)). It queues
a work notice (OpenRig: wake): an ordinary message, never a steer. At the
assignment limit, no new assignment opens, and the task goes on the attention
list (OpenRig: attention surface). The first factory has only the light path.

## 2 · How to turn an idea into a task brief

OpenRig calls the build "a lossy compression pipeline" (doc). What nobody
writes down is lost, and the builder invents a plausible replacement instead
of asking. A list of orders fails the other way: the builder becomes a typist.

1. For a larger goal (OpenRig: mission), first write one scope document: the
   pieces, what is out of scope, and each open decision with a recommendation.
2. Put decisions to the person one at a time. Dependent work waits on a
   recorded ask (OpenRig: human ask), never on someone's memory.
3. Write one task brief per task: the requester's words, settled decisions,
   acceptance criteria, what is out of scope, a reading list pinned at a
   commit, the assigned files (OpenRig: territory) and where questions go.
4. Give the goal and the context, not orders. The builder picks the "how"
   and ends with one candidate commit (OpenRig: candidate).
5. The brief is a map, not the ground. A mismatch with the code is a finding
   to raise, not a path to follow.
6. Before sending, reread the brief as an agent that has nothing else. Fix
   each "how would they know X?".

**In OpenRig:** the readiness test is that the spec, plus only what it points
to, must reproduce the intent for a cold reader
(`docs/reference/product-management-pass.md:6-66`, doc).

**For Hatchery:** Proposed, for [step 3b](./10-hatchery-plan.md#step-3b). The
brief is fixed when the task is created. It arrives as the session's first
message, never as a file in the workspace. "The map is wrong" and product
decisions go back as an ask, which puts the assignment on hold (OpenRig:
park). A request belongs to one turn and cannot outlive the harness process
(Decided, [D45](../design/decisions.md#d45)). An ask is its own record, because
a decision can wait for days with no sandbox up (Proposed, [P37](../design/decisions.md#p37)).

## 3 · How to judge one exact commit

Without a binding, "it passed" means nothing: on which commit, and is it
still true after the last fix? In OpenRig, two listed judges did not mean two
approvals unless `everyJudge: true` was set.

1. Every evidence record (OpenRig: proof drop) and every verdict (OpenRig:
   proof judgment) names one candidate commit, never a branch.
2. A check passes, fails or is indeterminate (killed, timed out).
   Indeterminate never counts as a pass.
3. A verdict is accept or reject, with a reason, and is never edited. The
   acceptance rule (OpenRig: `proofPolicy`) says who may judge.
4. "Accepted" is computed at the current candidate and criteria. A new
   candidate or an edited criterion makes older verdicts stale.
5. Keep five facts apart: recorded, accepted, merged, released, running. A
   `completed` turn is none of them.
6. If the intent needs something that does not exist yet, make a partial
   delivery (OpenRig: PARTIAL): name the gap and file a follow-on task. Do
   not narrow the claim.

**In OpenRig:** a verdict binds the judge, evidence hashes, the criterion's
revision and the rule (`packages/daemon/src/domain/proof/judgments.ts:205-261`).

**For Hatchery:** Review on one commit comes in
[step 3c](./10-hatchery-plan.md#step-3c) (Proposed, [P44](../design/decisions.md#p44)).
A review assignment names one pushed commit on a `hatchery/*` branch. It ends
with one append-only verdict. The server shows "accepted" only when, on the
PR's head commit, the latest review accepts and CI is green. The control plane
reads CI itself. A person merges. Then the requester records the delivery
result: `delivered`, `partial` or `not_done` ([P34](../design/decisions.md#p34)).

## 4 · How to get a review that is really independent

A review by the author, or by a reviewer that copied the author's summary,
adds cost and false confidence. OpenRig's code checks only that a judge is
listed, not whether it wrote the code.

1. Nobody reviews their own work. Compute independence from who contributed
   to the candidate, never from seat names, model or harness.
2. A checker who fixes something becomes an author. The fix needs a new
   checker.
3. Give two reviewers different questions: "does it really run?" (a pass
   means "I ran it") and "does each claim survive the source?".
4. Tag each miss. Missing context (OpenRig: CONTEXT-GAP) means: fix the
   brief. A missed check (OpenRig: JUDGMENT-GAP) means: fix the builder's
   checks.
5. Watch a test fail for the stated reason before you trust it.
6. If no independent reviewer exists, say "not independently reviewed".

**In OpenRig:** seat guidance says "Never review your own authorship" (doc),
but nothing in code checks it (`packages/daemon/src/routes/proof.ts:170-191`).
OpenRig also says harness diversity "does not by itself prove independence".

**For Hatchery:** Each review gets a new session that never saw the builder's
conversation (Proposed, [P35](../design/decisions.md#p35)). So it is
independent by construction. The API refuses a verdict from any session that
built, fixed or pushed to the task (Proposed, [P44](../design/decisions.md#p44)).
Both come in [step 3c](./10-hatchery-plan.md#step-3c). Where a review session
starts, and what it may read, are Open (see [Decisions needed](#decisions-needed)).

## 5 · How to build in parallel and integrate one piece at a time

Parallel builders that share files collide, and reviewing each piece alone
multiplies the review cost. In OpenRig, a shared checkout's index went stale
and work was committed from the wrong state (doc).

1. Use a delivery batch (OpenRig: wave) only for small-to-medium pieces whose
   files split cleanly. Never for design-uncertain or irreversible work.
2. Give each builder its own assigned files. Overlap means run in order.
3. Each builder freezes one candidate commit. After a rebase, its evidence
   must be earned again.
4. One integrator merges one candidate at a time. Then one review covers the
   merged range at one commit.

**In OpenRig:** the model is in `docs/reference/wave-sdlc.md:3-102` (doc).
The file split and merge order are conventions, not checks.

**For Hatchery:** Each builder is a session with its own sandbox (Decided,
[D5](../design/decisions.md#d5)) and its own branch. So the shared-checkout
failure cannot happen. Parallel work starts in
[step 3b](./10-hatchery-plan.md#step-3b) as several tasks with disjoint
assigned files. Each task has one build session and one PR (Proposed,
[P35](../design/decisions.md#p35)). Delivery batches come later.

## 6 · How to close out a release

A merged change is not a published release, and a published release is not
one running in production. OpenRig's code checks only that each release
evidence pointer is not empty.

1. Record each fact with its own receipt: verified, published, running,
   recorded as shipped. Publishing is a person's act.
2. Release notes say what changed, how it was checked and the known limits.
3. At the release close-out (OpenRig: release boundary), give every open task
   one disposition with a reason.
4. Keep lessons (OpenRig: lore) that changed a recent decision. Archive the
   rest.
5. Keep real-use testing (OpenRig: dogfood) after release apart from QA
   before it.

**In OpenRig:** the release close-out is a checklist with recorded reasons,
"not gates" (`docs/reference/release-boundary.md:1-75`, doc).

**For Hatchery:** Proposed, for phase 3. At first, only the open-work sweep: a
person starts it, and every open task needs one disposition with a reason.
Merging stays with people ([P44](../design/decisions.md#p44)). Tags and
deploys stay outside Hatchery.

## What we leave behind

- Markdown files as factory state (`SPEC.md`, `PROOF.md`, `slice.yaml`):
  Postgres is the record (Decided, [D10](../design/decisions.md#d10)).
- `rig scope` scaffolds and the advisory audit: typed rows and server checks
  replace them.
- Verdicts on an artifact instead of a commit: a Hatchery verdict always
  names one candidate commit.
- The system team (OpenRig: kernel) and a lead prompted on a clock: the
  control plane reacts to committed rows, and a person leads.
- Fixed pipelines (`conveyor`, `factory-rsi`) and stages pinned to a harness:
  stages name roles, never harnesses.
- `npm run gate`'s machine-wide lock and tmux delivery: each session has its
  own sandbox (Decided, [D5](../design/decisions.md#d5)).

## Decisions needed

These questions are Open. Each shows our leaning.

- Who is the author of input the factory sends, such as a work notice
  ([O16](../design/decisions.md#o16))? Leaning: the member it acts for.
- Which credential runs turns no member sent in person, such as reviews
  ([O17](../design/decisions.md#o17))? Leaning: API keys only.
- May a review session start at the candidate commit
  ([O18](../design/decisions.md#o18))? Today every session starts at the
  default-branch tip (Decided, [D46](../design/decisions.md#d46)). Leaning:
  no, the reviewer checks the candidate out.
- Who holds session roles on a task's sessions, and who answers its asks
  ([O21](../design/decisions.md#o21))? Leaning: copy the task's roles; the
  requester answers.
- May a reviewer read the builder's session ([O22](../design/decisions.md#o22))?
  Leaning: tasks, evidence links and summaries only.
- May a handoff note put one agent's text in front of another
  ([O23](../design/decisions.md#o23))? Leaning: yes, shown as untrusted, with a cap.
- How does a session no person watches handle an approval
  ([O24](../design/decisions.md#o24))? Leaning: it waits on the attention
  list with its deadline.
