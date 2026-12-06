# 02 · Designing a team

How do you lay out a team (OpenRig: rig) of agents that starts small, changes
safely and outlives any one conversation? How much should Hatchery build?

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are Proposed
unless marked._

## The short version

- **Keep the job apart from the conversation.** A seat (OpenRig: member, node)
  points at one session at a time. Check every act against that id.
- **Start with a builder and an independent reviewer.** Add a seat only for a
  reason you can name. Hatchery's first factory has no team at all.
- **Check everything, then write records, then start sessions.**
- **Put the job in a versioned agent template (OpenRig: AgentSpec).** Deliver it
  privately, and record which instructions each session got.
- **Store only what something acts on.** No sub-teams (OpenRig: pods) or
  relationships (OpenRig: edges) until a feature reads them.

## Is a sub-team needed?

For Hatchery, no. It is optional, and the first factory leaves it out.

- **OpenRig requires one.** Every team template (OpenRig: RigSpec) lists one or
  more, and each seat sits in one (`docs/reference/rig-spec.md:190`, doc).
- **But it gives little:** a name prefix (seat key `dev.build`), plus guidance
  and startup files its seats share. It is not a shared context window, a
  sandbox or an access boundary. Its recovery policy (`continuity_policy`) is
  stored, but nothing acts on its triggers, artifacts or restore protocol.
- **Hatchery makes it optional** (Proposed, [P33](../design/decisions.md#p33)).
  It stays out of the first factory and the first team design. Add one only when
  seats in one team need different shared guidance. It is then one column,
  `team_seats.sub_team_key`.

## 1 · How to keep the seat apart from the session doing it

If the job and the conversation are one record, a replacement looks like a new
job. Or the old conversation keeps acting for the job.

1. Give each seat an opaque id and a key named after its job (`review`, not
   `codex-1`). Harness (OpenRig: runtime), model and account are settings.
2. Point the seat at the seat's current session (OpenRig: occupant) with one
   column. "No current session" is normal. Never guess the newest session.
3. Keep four identities apart: seat, the seat's current session, activation,
   harness session. Never derive one from another.
4. Before any act for a seat, check in the same transaction that the caller is
   the seat's current session. A late call from a replaced session fails.
5. A seat's new settings apply to its next session, not the running one.

**In OpenRig:** A seat is a `nodes` row. OpenRig once counted every
harness-session registration as a new holder, then added a ledger: "a `sessions`
row is a REGISTRATION, not a tenure"
(`packages/daemon/src/db/migrations/060_occupant_tenures.ts:3-17`).

**For Hatchery:** Proposed for [step 3f](./10-hatchery-plan.md#step-3f). The
seat's current session is an ordinary session held for one task (OpenRig:
slice). Each review gets a new session ([P35](../design/decisions.md#p35)). The
seat history (OpenRig: occupant generation) is the seat's sessions in creation
order, with no new counter. A seat call checks `team_seats.current_session_id`
under the row lock, or gets `409`.

![A team template version creates a team with seats; the build seat points at its current session S7 and keeps S3 and S5 as seat history; S7 has two activations and two harness sessions, the second after a context handoff](./images/team-model.png)

_Four identities, each changing at its own pace._

## 2 · How to pick the smallest team that does the job

Every seat adds handoffs, waiting and invented gates. OpenRig cut seven team
templates from its built-in shelf.

1. Start with two seats: a builder responsible for the result, and an
   independent reviewer.
2. Add a seat for one of three reasons only: a different job with different
   inputs, independence, or capacity for separate pieces of work.
3. Choose team size apart from coordination. Two seats can follow a process
   template (OpenRig: workflow); ten can work by plain handoffs.
4. Write down what each seat produces and where it goes. A new seat assigns no
   work and grants no permission. Never invent work for an idle seat.
5. Independence means "did not write it, judged it separately". A different
   harness alone is not independence.

**In OpenRig:** The starter is a Claude Code builder and a Codex reviewer.
Adding seats "does not assign work, change permissions or create parallelism"
(`skills/_canonical/core/openrig-software-factory/SKILL.md:106-131`, doc).

**For Hatchery:** Proposed for phase 3 ([P33](../design/decisions.md#p33)). The
first useful factory, [steps 3a to 3c](./10-hatchery-plan.md#the-plan-in-order),
has no team. It has agent templates, tasks a member creates, and review on one
commit. Teams come at [step 3f](./10-hatchery-plan.md#step-3f), when a job needs
a lasting address, settings and lessons (OpenRig: lore) across many tasks. The
review session never held a build or fix assignment (OpenRig: queue item) on the
task ([P44](../design/decisions.md#p44)).

## 3 · How to build and change a team without half-built leftovers

A valid-looking file may not run. In OpenRig, a failed pre-launch check once
left an orphan team record, so a retry could not tell "start" from "restore".

1. Parse the team template strictly: reject unknown keys at every level. Allow
   no outside paths and no secrets.
2. Check everything before creating anything: references, unique keys, no
   cycles, available harnesses and permission modes. Report failures by kind.
3. Pin every referenced version, with a digest over every input. Write the
   records in one transaction and start nothing. Start sessions later.
4. Change a running team only by named commands (add, remove or change a seat),
   each with the team revision it expects. Added seats use the creation path and
   get the team guidelines (OpenRig: culture) stored on the team.
5. Remove a seat only when it holds no open work, or when the caller names where
   the work goes. Check again after every wait.

**In OpenRig:** Building parses, validates, checks files and orders the seats
before it creates anything
(`packages/daemon/src/domain/rigspec-instantiator.ts:1581-1628`).

**For Hatchery:** Proposed for [step 3f](./10-hatchery-plan.md#step-3f).
`POST /api/projects/:id/teams` writes the team and its seats in one transaction
with a command receipt ([P28](../design/decisions.md#p28)). It starts no
session. A seat's session starts when work arrives. Seat changes take
`expectedRevision` and a `clientId`. Removing a seat moves its open assignments
to a seat the caller names, or refuses.

## 4 · How to write agent templates that many seats and harnesses can share

Role text leaks between seats or into the product. OpenRig seats overwrote each
other's roles in a shared `CLAUDE.md` or `AGENTS.md` before per-seat delivery.

1. Keep the agent template (the job) apart from the team template (who sits
   where). A seat note (OpenRig: `CRAFT.md`) lets one template fill many seats.
2. Settings come from the seat, then the agent template, then defaults. A more
   specific layer may only make a safety setting stricter.
3. Version agent templates. A session pins one version and uses its bytes. New
   bytes come only as a new version.
4. Deliver role text privately to one conversation, never into shared repo
   files. If the harness cannot load something, say so or refuse.
5. Role text states duties. Only an enforced gate grants permissions.

**In OpenRig:** Harness and model come from the seat, then the variant (OpenRig:
profile), then the template's defaults
(`packages/daemon/src/domain/profile-resolver.ts:179-186`).

**For Hatchery:** Proposed ([P43](../design/decisions.md#p43)). Agent templates
come first, at [step 3a](./10-hatchery-plan.md#step-3a). They are useful without
teams: "start a session as a reviewer". The step waits for a risk test on where
each harness loads instructions ([R11](./10-hatchery-plan.md#r11)).

The template has no permission mode, because a mode is real only at one
harness's gate (Decided, [D32](../design/decisions.md#d32)). The runner places
it in the harness home, or passes it when it opens the harness. It never goes in
the workspace, so role text never reaches a commit.

## 5 · How to write team guidelines and stack the layers of instructions

Instructions from many places drift apart. OpenRig's PM team guidelines point at
`requirements.md`. Its PM agent template names `SPEC.md` the sole authority.

1. Use one fixed order, most general first: floor, team guidelines, sub-team
   guidelines, agent template, seat note, task brief (OpenRig: brief). Later
   layers add; they never silently replace.
2. The floor is the short text every agent gets. It covers honesty and stakes:
   show evidence, report status honestly, never push or publish without
   authorization, never leak secrets.
3. Store the exact text each session got, with its digest.
4. A change reaches a running session only through a visible message. Delivery
   is not proof it was read.
5. Keep one source of authority per subject. Enforce what must hold somewhere
   other than prose.

**In OpenRig:** Start-up material stacks in a fixed, additive order: agent
template, variant, team guidelines, then team, sub-team and seat files
(`packages/daemon/src/domain/startup-resolver.ts:14-27`).

**For Hatchery:** Proposed. Layers come at
[step 3a](./10-hatchery-plan.md#step-3a), team guidelines at
[step 3f](./10-hatchery-plan.md#step-3f). Before teams, the stack is floor,
agent template and task brief. Each session records what it got in
`sessions.instruction_versions`, with the text in Blob. Hatchery never edits the
repo's own `AGENTS.md`.

## 6 · How to use sub-teams and relationships only where something acts on them

Fields nothing reads mislead people and agents. OpenRig's relationships do not
route messages, enforce delegation, control permissions or affect transport.

1. Give each relationship kind one effect in code. If nothing reads a kind, do
   not add it. Until two kinds act, use a column on the seat.
2. Keep four things apart: who reports to whom, what must finish first, what
   starts first, and who may do what.
3. Escalation goes one step. If the target is missing or unclear, fall back to a
   person, visibly.

**In OpenRig:** Of five relationship kinds, two order start-up (`delegates_to`,
`spawned_by`) and two only describe. Escalation follows `delegates_to`, or else
`escalates_to` (`docs/reference/edge-types.md:22-28`, doc).

**For Hatchery:** Proposed for [step 3f](./10-hatchery-plan.md#step-3f). The
first team design has no sub-teams and no relationships. Work moves by handoff
([03](./03-work-and-handoffs.md) method 3). Questions go to the task's requester
as asks ([P37](../design/decisions.md#p37)).

A note from one seat to another, such as a work notice (OpenRig: wake), is
harness input that no member sent. Today harness input is only what members send
(Decided, [D42](../design/decisions.md#d42)). Its author is an open question
([O16](../design/decisions.md#o16)).

## What we leave behind

- **A holder ledger with its own counter:** the session id already fences a
  replaced session.
- **Start-order and descriptive relationships:** Hatchery never starts a whole
  team, and nothing would read the rest.
- **tmux, the local daemon, SQLite, per-seat folders:** harnesses run headless,
  Postgres is the record, and each session has its own sandbox.
- **System team and coordinator agent (OpenRig: kernel, kernel operator):**
  access comes from session roles; a launch plan is a product flow.
- **Auto-restart (OpenRig: keep_alive), idle reaper, seat pools:** the idle
  timeout and activations cover them. Add seats explicitly.
- **Team export (OpenRig: RigBundle), team restore points (OpenRig: rig
  snapshot):** in one organization, template versions are the package, and every
  turn that ran is saved. Export waits until we know who uses Hatchery after
  phase 1 (Open, [O10](../design/decisions.md#o10)).

## Decisions needed

Chapter 10 lists [all open questions](./10-hatchery-plan.md#open-questions).

- **Who is the author of harness input the factory sends?**
  ([O16](../design/decisions.md#o16)) Leaning: the member the factory acts for.
  That widens who sends harness input ([D42](../design/decisions.md#d42)).
- **Which credential runs a seat's turns that no member sent?**
  ([O17](../design/decisions.md#o17)) Leaning: API keys only, chosen per seat,
  with the credential owner's permission.
- **May a session start from a commit other than the default-branch tip?**
  ([O18](../design/decisions.md#o18)) Leaning: no. Keep the rule that a session
  starts from that tip ([D46](../design/decisions.md#d46)).
- **Who holds session roles on a session the factory creates?**
  ([O21](../design/decisions.md#o21)) Leaning: copy the task's roles.
- **Do we accept that seat calls widen the risk accepted in
  [10](../design/10-security.md)?** ([O23](../design/decisions.md#o23)) Leaning:
  yes, with limits.
