# 06 · Knowledge and context

How does an agent start work with the knowledge it needs, with a record of
what it was told? And how does what agents learn stay small and current?

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are
Proposed unless marked._

## The short version

- Compose a briefing in fixed layers from pinned sources. Every piece has an
  address, a revision and a hash. Nothing is cut silently.
- Choose the briefing by what the conversation still holds. Never replay it
  into a resumed conversation, and never restart a lost one silently.
- Put standing material and skills where the harness looks, never in the repo
  checkout. "Delivered" is not "used".
- Hand over with a recap from your own record, chosen by id, and make the new
  agent check the current state itself.
- Give each lesson (OpenRig: lore) a shape, a reason and a stage. Review
  lessons down at natural end points.

## 1 · How to build a briefing from pinned sources, in layers

A sandbox is thrown away, and a thin briefing looks just like a complete one.
In OpenRig, a manifest typo (`require:` for `requires:`) would have dropped a
piece silently, so the parser now rejects unknown keys.

1. Keep two things apart. The **task brief** is the text of the task (OpenRig:
   slice) itself. A **briefing** is what a session gets, task brief included.
2. Compose in fixed layers, from general to specific. First come organization
   rules, project docs, team guidelines (OpenRig: culture) and the agent
   template (OpenRig: AgentSpec). Then come lessons, the last changeover note
   (OpenRig: seat recap), a reading guide, the task brief and a current-state
   check (OpenRig: derive-your-own-delta).
3. Keep each kind of knowledge in one home, outside the sandbox. Each piece
   has an address, a revision and a hash. Quote or point to it; never reword.
4. Pin what the organization writes at session start. Let what ships with the
   product follow the running version, and record that version.
5. An empty layer says so. A missing required piece stops composition with a
   named error. Over budget, report what would be dropped. Never cut silently.

**In OpenRig:** the composer reads a briefing pack (OpenRig: context pack). It
throws rather than return a thinner result, and reports overage without
cutting (`packages/daemon/src/domain/context-packs/profile-composer.ts:158-221`).
Its pieces have no hash; the hash is Hatchery's addition.

**For Hatchery:** Proposed (phase 1): build nothing. The repo's files and the
member's message are the whole briefing. This assumes each harness reads the
repo's instruction files on its own, which is not yet checked (risk test
[R11](./10-hatchery-plan.md#r11)). Whether Claude Code reads the repo's
`CLAUDE.md` at all is Open ([O26](../design/decisions.md#o26)).

From [step 3e](./10-hatchery-plan.md#step-3e), the API composes an immutable
`briefings` row in the same transaction as the message that carries it
(Proposed, [P46](../design/decisions.md#p46)). A missing required piece
rejects the command before anything is queued. Rules, guidelines, lessons and
notes get immutable revisions in Postgres. A session pins them in
`sessions.knowledge_pin`, the twin of its base commit.

## 2 · How to pick the briefing for the situation

OpenRig replayed boot instructions into resumed conversations ("ghost
instructions"). It also silently started fresh a seat that had lost its resume
token. The seat looked healthy, but had lost its identity.

1. Name the briefing type (OpenRig: situation profile) by what the
   conversation still holds:

   | Briefing type                  | The conversation still holds                     | Send                                                         |
   | ------------------------------ | ------------------------------------------------ | ------------------------------------------------------------ |
   | Fresh start                    | Nothing                                          | All layers, at the job's depth                               |
   | Native resume                  | Everything                                       | No briefing; place the same pinned files again               |
   | Changeover (OpenRig: handover) | Nothing, but there is a history                  | All layers, a recap, the task brief, the current-state check |
   | After context compaction       | Standing instructions, if the harness keeps them | A recap, the task brief, pointers to re-read                 |
   | Re-briefing (OpenRig: refocus) | Everything, but one source is out of date        | Only the changed pieces, as a visible message                |

2. Write the recovery policy (OpenRig: restore policy) down before anything
   fails: resume if possible, always start fresh, or start from a summary.
3. Pick depth by job. Planners get the full read set. Builders get the project
   frame, the task brief and the current-state check.
4. A failed resume never becomes a silent fresh start. Stop and ask, or change
   over visibly, and record which happened.

**In OpenRig:** under `resume_if_possible`, a seat with a prior session but no
resume token stops as `awaiting-decision`, unless a person asked for `--fresh`
(`packages/daemon/src/domain/restore-orchestrator.ts:1713-1724`).

**For Hatchery:** leave stop-and-ask. Work goes on with nobody watching, so a
native resume that fails on version or format becomes a visible context handoff
(Decided, design [05](../design/05-harness-adapters.md#the-runner)). That
handoff will carry a changeover briefing (Proposed for phase 2,
[P45](../design/decisions.md#p45)). A handoff after lost session files is still
Open ([O19](../design/decisions.md#o19)).

Each activation records a restore result (OpenRig: restore status), as in
[04](./04-keeping-work-alive.md#1--how-to-report-a-restore-honestly)
(Proposed for phase 1, [P40](../design/decisions.md#p40)). Mid-activation, a
re-briefing is only a message. Standing files change at the next activation.

## 3 · How to deliver a briefing and skills, and record what arrived

Storing context is not delivering it, and delivering it is not the agent using
it. OpenRig seats once overwrote each other's text in a shared `CLAUDE.md`.

1. Record three facts apart: **composed**, **delivered** (the bytes reached
   the harness) and **used** (behaviour shows it).
2. Before the harness opens, place standing material in its own locations:
   rules, guidelines, agent template, lessons, skills. Never write it into the
   repo checkout or a shared file.
3. Send session material once, as a visible message.
4. Ship procedures as skills, not startup text. The trigger is always visible;
   the body loads on a match. If a harness cannot look in a skills folder, send
   a catalogue that replaces any earlier list.
5. Never claim a skill reached a harness that cannot load it. Test by
   behaviour, in a fresh session.

**In OpenRig:** role delivery (OpenRig: projection) maps each resource to the
harness's own location. A seat's own instructions go as text, never into a
shared file (`packages/daemon/src/domain/runtime-adapter.ts:215-229`).

**For Hatchery:** from [step 3a](./10-hatchery-plan.md#step-3a), once risk
test [R11](./10-hatchery-plan.md#r11) passes, the runner delivers roles
before `open()` (Proposed, [P43](../design/decisions.md#p43)). It places the
pinned standing files and Hatchery's own skills in the harness home, never
the workspace. It does this at each activation, records each hash and result,
and keeps the files out of bundles.

The session part of a briefing rides on the member's message (Proposed,
[P46](../design/decisions.md#p46)). So every harness input still comes from a
member, as [D42](../design/decisions.md#d42) says. A briefing counts as
delivered at the harness's own `turn.started`, not at `consumed`.

## 4 · How to hand work to a new conversation

A full old transcript floods the new conversation with dead ends, and no recap
loses the reasons. OpenRig once looked up a recap by a reused name. It read
the successor's own fresh record and silently returned nothing.

1. Keep two recaps. The outgoing conversation writes a **changeover note** at a
   planned boundary: decisions and why, open work, what not to repeat. A
   **recap from the record** holds the last exchanges, bounded, with visible
   truncation and a pointer to the full record.
2. Build the record recap before the successor starts, from your most durable
   record. Select it by id, never by a reusable name.
3. Give fast-changing facts (branch state, failing tests, open PRs) as a
   current-state check: commands to run, never remembered values.
4. The successor replies first with a dated "what is true now" note. A
   disagreement with the briefing is a finding: fix the source.

**In OpenRig:** the record recap is capped, resolved before launch, checked
against the predecessor's resume token, and names every "no recap"
(`packages/daemon/src/domain/predecessor-recap-resolver.ts:1-30`).

**For Hatchery:** in phase 2, the recap comes from the timeline in `items`,
not from the harness session files that just failed to load (Proposed,
[P45](../design/decisions.md#p45)). Stop at the last saved turn; a later lost
turn is named, not replayed. Add the current-state check and checked facts:
branch, head and base commit, harness version and restored bundle.

From [step 3f](./10-hatchery-plan.md#step-3f), at a planned seat changeover,
a member's command asks for a changeover note (Proposed). It is a paid turn
the member can skip.

## 5 · How to turn experience into lessons and keep them few

Learning dies with the conversation, or lands in shared advice with no source.
A large lessons file "stops constraining and starts justifying".

1. Write each lesson in one shape: when it applies, the tempting wrong move,
   what to do instead, and why.
2. A lesson belongs to the job that learned it. Its stage (how far to trust
   it) is separate from who can see it.
3. Promote by rewriting in the destination's words, with the reason and a
   link back. Never paste a transcript.
4. Demote visibly: "superseded" names a successor; "retired" means do not use.
5. At a natural end point, keep each lesson that changed a decision recently.
   Archive the rest out of briefings, and retire the wrong ones.

**In OpenRig:** the lesson `stage` field takes exactly `wip`, `provisional`,
`established`, `canonical`, `superseded` or `retired`
(`packages/daemon/src/domain/scope/types.ts:107-125`).
The lessons review (OpenRig: memory distillation) at each release close-out
(OpenRig: release boundary) is written down, but nothing runs it (doc).

**For Hatchery:** lessons come in [step 3e](./10-hatchery-plan.md#step-3e)
(Proposed, [P46](../design/decisions.md#p46)). They are keyed by project and
agent template, with four stages: `draft`, `accepted`, `superseded`,
`retired`. A member saves a lesson from a timeline item and writes the text
fresh, because a transcript can hold a secret. A member starts a lessons
review, or an over-budget briefing prompts one. A lesson that becomes a
project rule goes into the repo by PR.

## What we leave behind

- Terminal text delivery and paced walks (`rig walk`): Hatchery runs
  harnesses headless (Decided, [D36](../design/decisions.md#d36)).
- Seat folders on one host for lessons and skills: sandboxes are disposable,
  so the repo and Postgres hold knowledge.
- Hidden re-briefing hooks: a re-briefing is a visible message.
- A compaction enforcer that types `/compact`: compaction is a harness
  operation, offered by capability. Whether Hatchery adds a `compact` input
  is Open ([O20](../design/decisions.md#o20)).
- Starter sessions (OpenRig: agent images): saved state is the session bundle.

## Decisions needed

- Who authors a briefing the factory sends, such as for a scheduled start
  ([O16](../design/decisions.md#o16))? Leaning: the member it acts for.
- May a context handoff follow lost harness session files
  ([O19](../design/decisions.md#o19))? Leaning: yes, always visible.
- Add a `compact` input kind, and a handoff after a full context window
  ([O20](../design/decisions.md#o20))? Leaning: not needed for
  [steps 3a to 3c](./10-hatchery-plan.md#the-plan-in-order).
- Who holds session roles on sessions the factory creates
  ([O21](../design/decisions.md#o21))? Leaning: copy the task's roles. Who
  may accept a lesson or edit team guidelines waits for
  [steps 3e and 3f](./10-hatchery-plan.md#the-plan-in-order).
- May an agent read another session ([O22](../design/decisions.md#o22))?
  Leaning: tasks, evidence links and summaries only, never transcripts.
- Agent tools let one agent's text reach another session's agent, as
  changeover notes do. Accept that risk ([O23](../design/decisions.md#o23))?
  Leaning: yes, with the sender shown and the text treated as untrusted.
