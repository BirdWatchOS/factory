# 01 · Words

This chapter gives each OpenRig idea one plain Hatchery name. Every name must
say plainly what the thing is (Decided, [D35](../design/decisions.md#d35)). The
user also asked for factory and business words.

_OpenRig as read at commit `448a0f3` on 2026-12-06. Names are Proposed unless
marked Decided._

## The user's three decisions

The user decided three names on 2026-12-06: team, team guidelines and task
(Decided, [D55](../design/decisions.md#d55)).

| OpenRig                | Hatchery            | What it is                                                                                                                                                                                   |
| ---------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| rig                    | **team**            | A named set of agent seats that work together, made from a team template. Never write "team member": a member is a person.                                                                   |
| culture (`CULTURE.md`) | **team guidelines** | Written guidance every seat in a team reads about how to work together. Advice, not enforced.                                                                                                |
| slice                  | **task**            | A bounded piece of work with a task brief and acceptance criteria, taken from brief to an accepted change. A member who gives an agent a task in an ordinary session creates no task record. |

**Is a sub-team (OpenRig: pod) needed?** OpenRig requires one. Every team has at
least one, and every seat sits in one (`docs/reference/rig-spec.md:190`, doc).

For Hatchery a sub-team is optional (Proposed,
[P33](../design/decisions.md#p33)). Leave it out of the first useful factory,
[steps 3a to 3c](./10-hatchery-plan.md#the-plan-in-order). Leave it out of the
first team design too, at [step 3f](./10-hatchery-plan.md#step-3f). Add one only
when seats in one team need different shared guidance.

## Words that keep one meaning

These words already have one Decided meaning in the
[glossary](../design/02-glossary.md). Never give one a second meaning.

| Hatchery word  | What it means                                                                                                         | So OpenRig's … is called                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **member**     | A person in the organization ([D27](../design/decisions.md#d27)).                                                     | member (a place in a team) → **seat**                                            |
| **workspace**  | The repo checkout in the sandbox ([D26](../design/decisions.md#d26)).                                                 | `workspace` (a team's repo folders) → no new name needed                         |
| **request**    | An approval or question the agent waits on inside one turn ([D45](../design/decisions.md#d45)).                       | human ask → **ask**                                                              |
| **snapshot**   | A Vercel snapshot, such as the harness snapshot. Never used to save a session.                                        | rig snapshot → **team restore point**                                            |
| **bundle**     | The session bundle saved at each turn end, and the git bundle inside it.                                              | `RigBundle` → **team export**                                                    |
| **checkpoint** | The hidden git ref `refs/hatchery/checkpoints/<turnId>`.                                                              | checkpoint (a saved progress summary) → **progress note**                        |
| **activation** | One Workflow run's hold on a session's lease ([D23](../design/decisions.md#d23)). Starting one is "waking a session". | wake → **work notice**                                                           |
| **turn**       | One user message and the agent's whole reply. A turn that ends `completed` closes no assignment.                      | no clash                                                                         |
| **workflow**   | Vercel Workflow and its runs, steps and hooks.                                                                        | Workflow (a declared process) → **process template**, **process run**, **stage** |
| **session**    | One durable conversation with one harness about one project.                                                          | session (one launch in a seat) → **launch record**                               |
| **generation** | The lease counter.                                                                                                    | occupant generation → **seat history**                                           |
| **outcome**    | How a turn ended: `completed`, `interrupted`, `failed`, `cancelled` or `lost` ([D25](../design/decisions.md#d25)).    | restore status, step exit → **restore result**, **stage result**                 |
| **owner**      | Always qualified: session owner, organization owner or credential owner ([D27](../design/decisions.md#d27)).          | owned files, merge owner → **assigned files**, **integrator**                    |
| **group**      | Only in the definition of the organization ([D26](../design/decisions.md#d26)).                                       | pod → **sub-team**                                                               |

## Easy to confuse

- **Work handoff vs context handoff vs seat changeover.** A work handoff closes
  one assignment and opens the next. A context handoff starts a new harness
  session in the same session. A seat changeover puts a new session in a seat.
- **Task brief vs briefing.** The task brief is the task's own text. It is one
  piece of the briefing, which is everything a session is given to read.
- **Ask vs request.** An ask is a question to a person that outlives the
  session. A request belongs to one turn and ends with it (Decided,
  [D45](../design/decisions.md#d45)).
- **Work notice vs waking a session.** A work notice is a message that points a
  session at its assignment. Waking a session starts an activation.
- **Process run vs Workflow run.** A process run lives for weeks as Postgres
  rows. A Workflow run is one Vercel Workflow run, such as one activation. Never
  shorten "process run" to "run".
- **Delivery result vs close-out reason vs turn outcome.** The delivery result
  says what a task delivered. A close-out reason says why one assignment ended.
  A turn outcome says how one turn ended.

## All names

A chapter gives OpenRig's word once, at first use: "team (OpenRig: rig)".

### Work and its movement

| OpenRig                         | Hatchery                                              | What it is                                                                                                          |
| ------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| slice                           | **task** (Decided, [D55](../design/decisions.md#d55)) | A bounded piece of work, taken from task brief to an accepted change.                                               |
| queue item (`qitem`), hop       | **assignment**                                        | One part of a task, such as build, review or fix, held by exactly one session.                                      |
| transition log                  | **`task_transitions`**                                | The append-only log of every change to a task, which is also the audit record.                                      |
| hot-potato closure              | **close-out**                                         | Ending an assignment with a required reason: `done`, `handed_off`, `declined`, `cancelled`, `replaced` or `failed`. |
| handoff                         | **handoff** ("work handoff")                          | Closing one assignment and opening the next in one transaction.                                                     |
| wake                            | **work notice**                                       | An ordinary message plus a queued turn that only points at the assignment. Not a record, never a steer.             |
| park (`blockedOn`)              | **hold**                                              | Setting an assignment aside until a named thing happens, such as an ask being answered.                             |
| timer (`--wake-after`)          | **reminder**                                          | A work notice that fires once at a set time for an assignment on hold.                                              |
| mission                         | **goal**                                              | A result the project wants, which collects the tasks needed to reach it.                                            |
| brief                           | **task brief**                                        | The task's own text: the requester's words, settled decisions and a reading list pinned at a commit.                |
| proof contract                  | **acceptance criteria**                               | The observable results a task promises, each later paired with evidence.                                            |
| candidate (`candidate_sha`)     | **candidate commit**                                  | The exact commit offered for checking.                                                                              |
| proof drop                      | **evidence record**                                   | One stored piece of evidence: the candidate commit, its kind and the result observed.                               |
| proof judgment                  | **verdict**                                           | A reviewer's accept or reject, bound to one candidate commit.                                                       |
| lock (plan lock, delivery lock) | **sign-off**                                          | A person's recorded yes to a plan or a delivery.                                                                    |
| wave                            | **delivery batch**                                    | Several tasks built in parallel, integrated one at a time, then reviewed together.                                  |
| territory                       | **assigned files**                                    | The files one builder in a delivery batch may change. It is not a permission.                                       |
| release boundary                | **release close-out**                                 | The once-per-release pass that decides what happens to every seat, lesson and open assignment.                      |
| Workflow, workflow spec         | **process template**                                  | A versioned definition of the stages work moves through and who does each.                                          |
| workflow instance               | **process run**                                       | One use of a process template on a task, kept as Postgres rows.                                                     |
| workflow step, packet, exit     | **stage**, **stage assignment**, **stage result**     | One part of a process, the assignment that carries it, and what the seat reports at its end.                        |
| human gate                      | **sign-off stage**                                    | A stage that only a person's recorded decision can pass.                                                            |

### People in the loop

| OpenRig                            | Hatchery           | What it is                                                                                                                                     |
| ---------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| human ask                          | **ask**            | A question to a person that outlives the turn and the session that asked it.                                                                   |
| attention surface, For You         | **attention list** | What needs a person ("needs action"), kept apart from what they should know ("update").                                                        |
| default receiver                   | **default person** | Who gets a message or answer when nothing names someone more specific. In OpenRig it is a seat.                                                |
| Mission Control                    | **dashboard**      | The read view over all work, with audited actions.                                                                                             |
| kernel operator (`operator.agent`) | **coordinator**    | The agent a person talks to first, which suggests a team and starts it. In Hatchery, a launch plan flow comes first, never an always-on agent. |
| kernel                             | **system team**    | OpenRig's built-in supervising team. Not needed: the control plane and the recovery job do its work.                                           |

### Team and seats

| OpenRig                       | Hatchery                                                         | What it is                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| rig                           | **team** (Decided, [D55](../design/decisions.md#d55))            | A named set of agent seats that work together, made from a team template.                                           |
| culture (`CULTURE.md`)        | **team guidelines** (Decided, [D55](../design/decisions.md#d55)) | Written guidance every seat in a team reads. Advice, not enforced.                                                  |
| `RigSpec`                     | **team template**                                                | The versioned definition of a team: its seats, agent templates, relationships and team guidelines.                  |
| pod                           | **sub-team**                                                     | A part of a team whose seats share guidance and startup files. Optional.                                            |
| member (in a `RigSpec`), node | **seat**                                                         | A lasting place in a team, held by one session at a time.                                                           |
| occupant                      | **the seat's current session**                                   | The one session holding a seat now. Always say "the seat's".                                                        |
| occupant generation           | **seat history**                                                 | The ordered list of sessions that held a seat. No new counter: the session id is the fence.                         |
| edge                          | **relationship**                                                 | A declared tie between two seats, such as "assigns work to" or "escalates to".                                      |
| AgentSpec                     | **agent template**                                               | A versioned definition of one kind of agent: instructions, skills, preferred harness and model. No permission mode. |
| orchestrator                  | **lead**                                                         | Whoever keeps work moving inside one team. In the first factory, a person.                                          |
| restore status                | **restore result**                                               | What one restore achieved: `fresh`, `resumed`, `resumed_older_bundle` or `context_handoff`.                         |
| seat handover                 | **seat changeover**                                              | Replacing a seat's current session on purpose.                                                                      |
| apprentice handover, mechanic | **supervised changeover**, **changeover helper**                 | A changeover with checks, and the seat that runs them.                                                              |
| seat recap (`RECAP.md`)       | **changeover note**                                              | The outgoing session's decisions and reasons, written for the next session in the seat.                             |
| restore-check                 | **restore preview**                                              | A read-only check of whether a session or seat can come back, before anything is created.                           |
| `keep_alive`                  | **auto-restart**                                                 | Restarting a seat whose session fell over, within a retry budget. Never after a deliberate stop.                    |

### Knowledge

| OpenRig               | Hatchery                | What it is                                                                                                 |
| --------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| context pack          | **briefing pack**       | A versioned library of context pieces, from which briefings are composed.                                  |
| (no single name)      | **briefing**            | Everything a session is given to read at the start, with a source for each piece.                          |
| situation profile     | **briefing type**       | Which briefing a session gets: fresh start, seat changeover, or after context compaction.                  |
| refocus               | **re-briefing**         | Giving key orientation again to a running session, at a safe point.                                        |
| derive-your-own-delta | **current-state check** | The last step of a briefing: the agent checks fast-changing facts itself.                                  |
| lore                  | **lessons**             | What was learned while working, kept for later sessions. Hatchery keys them by project and agent template. |
| memory distillation   | **lessons review**      | At the end of a release: keep lessons that changed a decision, archive the rest, retire wrong ones.        |

### Running agents and building

| OpenRig                               | Hatchery                                                         | What it is                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| runtime                               | **harness** (Decided, [D36](../design/decisions.md#d36))         | The program that runs the agent loop.                                                                        |
| runtime adapter (`RuntimeAdapter`)    | **harness adapter** (Decided, [D36](../design/decisions.md#d36)) | Code that drives one harness and turns its native events into Hatchery events.                               |
| projection                            | **role delivery**                                                | Placing an agent template's instructions and skills where the harness reads them, never in the workspace.    |
| arteries                              | **high-risk shared code**                                        | Code many features share, where small changes have caused broad regressions.                                 |
| test layers                           | **test levels**                                                  | The ordered kinds of tests, from unit tests to live-model checks.                                            |
| stub-agent scenario                   | **scripted-agent test**                                          | A test that runs the system with a scripted fake agent instead of a model.                                   |
| `FakeProvider`, stand-in model server | **fake model server**                                            | A local server that answers a real harness's model calls from a script and logs the exact bytes it received. |
| source stamp                          | **checked-against commit**                                       | The commit an as-built doc was last checked against.                                                         |
