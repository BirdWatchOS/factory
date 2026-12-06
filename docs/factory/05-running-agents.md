# 05 · Running agents

Hatchery drives four third-party harnesses (OpenRig: runtimes): Claude Code,
Codex, Pi and Antigravity. How do we run them through one contract, so each
session's report is true even when nobody watches?

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are
Proposed unless marked._

## The short version

- Offer a capability only after a test showed it works on the pinned version.
- Move each input through five stages. After doubt, never resend: ask a person.
- Trust only the conversation the harness reports, checked against your
  request.
- Give every list of status words an honest "unknown". A turn ending is not
  the work being done.
- Put only chosen things into the harness, and read them back: the permission
  mode (OpenRig: permission policy), one credential, role files outside the
  workspace.

## 1 · How to offer only what a harness has been shown to do

All harnesses look alike behind one interface, but they behave differently.
One OpenRig fix refused every Claude seat that set a permission mode. CI
lacked that launch path, and OpenRig's own seats used the default, so real use
missed it too (doc).

1. For each harness version, answer each capability `supported`,
   `not_supported` or `not_checked`. A missing answer is `not_checked`. Write
   limits as plain sentences.
2. Test the adapter in the levels of [09](./09-building-the-factory.md),
   cheap first. Level 4 is a fake harness with injected faults. Level 7 is
   the real harness on a fake model server (OpenRig: stand-in).
3. Check the checker. Each case must fail on a broken adapter, for its own
   reason. A timeout is not that reason.
4. Offer a capability only when it passed levels 4 and 7. NOT RUN is not a
   pass.
5. When a team (OpenRig: rig) is set up, refuse a seat that needs a mode its
   harness cannot enforce.

**In OpenRig:** each optional part of the harness adapter (OpenRig: runtime
adapter) is a capability
(`packages/daemon/src/domain/runtime-adapter.ts:267-340`).

**For Hatchery:** capabilities are proven before they are offered (Proposed,
[P42](../design/decisions.md#p42)). Pi comes first, in phases 0 and 1; the
other harnesses come later. Each flag in design
[05](../design/05-harness-adapters.md)'s `HarnessCapabilities` gets one of
the three answers. The UI offers only `supported`.

A harness snapshot reaches `ready` only when levels 4 and 7 pass. The record
is kept beside the version pin in `infra/harness-snapshot/`. Level 7 runs in
a fresh sandbox with all network denied (risk test
[R13](./10-hatchery-plan.md#r13)).

## 2 · How to hand input to a harness exactly once

Retries and replaced runners make it easy to send a prompt twice, or to lose
it unseen. OpenRig's runner remembers what it sent only while its process
lives. After a replacement, taken input has "result unknown" (doc).

1. Move each input through five stages, each with its own proof: stored by
   the API, taken by the runner, cleared to send by the API, submitted (the
   harness's own signal that a turn began) and ended.
2. After doubt, never repeat an effect on the harness. Report "unknown" and
   let a person decide.
3. An interrupt names its exact turn, never "whatever runs now".
4. One runner process per activation remembers what it sent. If it dies, the
   activation ends.
5. A work notice (OpenRig: wake) is a new message, never a steer. It only
   points at the assignment (OpenRig: queue item). Agents check their open
   assignment every turn, so a lost notice delays work but never loses it.

**In OpenRig:** a submission the runner cannot prove stays `indeterminate`,
never `delivered` (`docs/reference/harness-runner-contract.md:372-381`, doc).

**For Hatchery:** Proposed. The stages and runner rules come in phase 1, on
the runner protocol in design [05](../design/05-harness-adapters.md#the-runner)
and [08](../design/08-api-and-streaming.md#routes-for-the-runner). Work
notices come in [step 3b](./10-hatchery-plan.md#step-3b), staged by the
handoff transaction ([P36](../design/decisions.md#p36)).

- The stages map to records that exist: `pending`, `delivered`, `consumed`,
  `turn.started` and `turn.ended`.
- A notice counts as delivered at `turn.started`. `consumed` comes before the
  prompt is sent, so it does not prove delivery.
- After a `lost` turn, no notice goes out. The assignment goes to the
  attention list (OpenRig: attention surface).
- Gap: `waitForTurnEnd` ([06](../design/06-orchestration.md)) records `lost`
  without checking `consumed`. Risk test [R6](../design/12-roadmap.md#r6)
  should cover this.

## 3 · How to know which conversation a launch opened

A launch that "worked" can be in the wrong conversation. OpenRig documents a
Codex seat that was started fresh, then stopped and launched again. It came
back in the conversation the fresh start had replaced, while reporting that
it resumed (doc).

1. Give every opening of the harness its own launch id, stamped on every fact
   the runner writes. A fact without the current id does not count.
2. After open, ask the harness which conversation it has. On resume, reopen
   exactly the requested one: never "latest", never a new one.
3. Compare requested with opened, and record one word: resumed, missing,
   mismatch or unconfirmed. On a mismatch, stop. Never switch.

**In OpenRig:** Pi's runner stamps a `launchId` into its state file, and
readiness ignores other ids
(`packages/daemon/src/adapters/pi-runner-protocol.ts:87-109`).

**For Hatchery:** every launch says what it opened, in phases 0 and 1
(Proposed, [P40](../design/decisions.md#p40)).

- `session.ready` gains a launch id, the harness session it opened, the
  effective model and a restore result (OpenRig: restore status): `fresh`,
  `resumed`, `resumed_older_bundle`, or `context_handoff` with a reason. See
  [04](./04-keeping-work-alive.md#1--how-to-report-a-restore-honestly).
- A mismatched or unconfirmed resume never sends `session.ready`. The session
  goes `failed`.
- The Decided design has one context handoff reason: `incompatible`
  (design [05](../design/05-harness-adapters.md#the-runner)).
- Two more are Open: `files_missing` ([O19](../design/decisions.md#o19)) and
  `context_full` ([O20](../design/decisions.md#o20)).
- Seat history (OpenRig: occupant generation) needs no counter. The session
  id names the seat's current session.

## 4 · How to report what happened with words that admit doubt

A status word one reader does not know reads as fine to it and as a failure
to another. That is why OpenRig keeps one shared module of these words. In
one OpenRig trial, Claude ended its turn `completed`, then its background task
died (doc).

1. Keep one list of status words per thing, with the proof for each word.
2. Give every list an honest "unknown". Show a word the reader does not know
   as unknown.
3. Asked is not done, and silence is not a fact. No heartbeat means "no news
   since T". An exit never reads as idle.
4. A turn ending is not the work being done. A task (OpenRig: slice) is
   delivered only on evidence checked outside the agent, such as a CI result.
5. Do not claim what nobody can know, such as which model answered.

**In OpenRig:** delivery words include `failed-effect-unknown` and `unknown`
(`packages/daemon/src/domain/connection-contract.ts:14-38`).

**For Hatchery:** Proposed. Status words come in phase 1. Acceptance on
evidence comes in [step 3c](./10-hatchery-plan.md#step-3c), with review on
one commit ([P44](../design/decisions.md#p44)).

- `completed` already means success only (Decided,
  [D25](../design/decisions.md#d25)). `lost` is the unknown turn outcome.
- One module in `packages/contracts` (planned) holds every status list.
  Clients show an unknown value as "unknown".
- A hijacked agent can write into its own timeline, so `task_close` is only a
  claim. The server computes "accepted" from a verdict and a CI status it
  reads itself.

## 5 · How to make permissions and credentials real at launch

A setting means nothing until the harness enforces it. OpenRig's Locked,
Standard and Open policies are only intent: a recorded name installs no rule.
And a stray `ANTHROPIC_API_KEY` can make Claude bill the wrong source.

1. Store the requested permission mode with who chose it and why. Set it
   where the harness is known, never on a template.
2. Start the harness from an empty environment plus an allow-list. Treat
   sockets and helper programs as credentials.
3. Before open, check every source the harness ranks above the chosen
   credential. If one is present, or cannot be read, refuse the launch.
4. After open, read back the effective mode and, where the harness reports it,
   the credential source. When nobody watches, refuse a mode that differs from
   the request.
5. Nobody to ask is not permission. A request waits, visibly. No timeout
   grants it.
6. Make the sandbox the hard limit. Pick an unattended session's mode so
   routine work never asks.

**In OpenRig:** the Claude credential check names each conflict with a
remedy, and edits no one's configuration
(`packages/daemon/src/domain/claude-credential-precedence.ts:4-28`).

**For Hatchery:** Proposed. Requested versus effective mode comes in
[step 3b](./10-hatchery-plan.md#step-3b). Credential checks come with risk
test [R14](./10-hatchery-plan.md#r14). How work no person watches handles a
request is Open ([O24](../design/decisions.md#o24)).

- The mode is never on the agent template (OpenRig: AgentSpec). The session
  holds it today, a seat later.
- A request stays `pending` on the attention list. Nothing answers it outside
  the selected mode's declared policy, and the gate fails closed (Decided,
  [D32](../design/decisions.md#d32)).
- A repo's Claude Code settings must not widen the mode or add an allowing
  hook (Proposed, [P50](../design/decisions.md#p50)). So for now Claude Code
  loads no repo settings. Whether it reads the repo's `CLAUDE.md` is Open
  ([O26](../design/decisions.md#o26)).
- A repo file that redirects the provider stops the activation with
  `credential_conflict`. The credential stays `active`: the fault is the
  repo's.

## 6 · How to deliver a seat's role without touching the repo

OpenRig had to fix this: "A seat's role no longer overwrites the others' in a
shared `CLAUDE.md` or `AGENTS.md`" (doc). Role text in the checkout would
also ride into every diff.

1. Resolve the session's agent template into a manifest: each file, its hash
   and its target in this harness.
2. Place it outside the workspace: in the harness home, or in the harness's
   launch-time instruction option.
3. Give each entry a result: delivered, skipped or failed. Show the skips.
   Delivered is not loaded.
4. Pin one template version per session. Deliver it again at each activation.

**In OpenRig:** role delivery (OpenRig: projection) gives Codex its guidance
as launch-local `developer_instructions` by default, not as an edit to
`AGENTS.md` (`packages/daemon/src/adapters/codex-runtime-adapter.ts:2215-2221`).

**For Hatchery:** from [step 3a](./10-hatchery-plan.md#step-3a), once risk test
[R11](./10-hatchery-plan.md#r11) passes, the runner delivers roles (Proposed,
[P43](../design/decisions.md#p43)). The target is
`/vercel/sandbox/home/<harness>` or a harness open option. Each activation
records each entry's hash, target and result. A new template version reaches
new sessions only.

## What we leave behind

- Terminal machinery and terminal-only harnesses, such as tmux panes, screen
  reading and Cursor: we drive harnesses headless and read events (Decided,
  [D36](../design/decisions.md#d36)).
- Harness definitions loaded at run time: harnesses are pinned in the harness
  snapshot (Decided, [D5](../design/decisions.md#d5)).
- Permitting at once when nobody can be asked: it breaks the fail-closed gate
  (Decided, [D32](../design/decisions.md#d32)).
- The system team's (OpenRig: kernel) broad defaults: access comes from
  session roles (Decided, [D27](../design/decisions.md#d27)).
- Machine-local tokens and a shared `CODEX_HOME`: each session has its own
  runner token and sandbox.

## Decisions needed

- Who authors the factory's work notices ([O16](../design/decisions.md#o16))?
  Leaning: the member who created the task.
- Which credential runs unattended turns ([O17](../design/decisions.md#o17))?
  Leaning: API keys only, allowed by their credential owner.
- May lost harness session files lead to a context handoff
  ([O19](../design/decisions.md#o19))? Leaning: yes, always visible.
- Add a `compact` input where it is `supported`
  ([O20](../design/decisions.md#o20))? Leaning: not needed for
  [steps 3a to 3c](./10-hatchery-plan.md#the-plan-in-order).
- How does a session nobody watches handle a request
  ([O24](../design/decisions.md#o24))? Leaning: it waits, with a deadline on
  the attention list; the user picks how long.
