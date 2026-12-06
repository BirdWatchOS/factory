# 09 · Building the factory

How do we change Hatchery safely when agents write most of the changes? The
risky parts run in programs we do not control: harnesses (OpenRig: runtimes),
Vercel Sandbox and Workflow, and model providers.

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are
Proposed unless marked._

## The short version

- Run the lowest test level (OpenRig: test layer) that reaches your change.
  "Not run" is no pass.
- A regression test counts only after it has failed on purpose.
- A change to high-risk shared code (OpenRig: arteries) needs a test. Log each
  defect that escapes.
- Test each real harness against a fake model server before you trust it.
- Docs, checks and release notes say what they cover and what they do not.

## 1 · How to pick tests by the boundary you changed

A green run gets read as "it works" when it proved something narrower. In an
OpenRig 0.7.1 release candidate, a Codex seat stopped at "Hooks need review"
after an upgrade. Source tests, scripted-agent tests (OpenRig: stub-agent
scenarios) and the upgrade check all passed. None ran a real Codex.

1. Write the test levels down: what each proves, what it cannot prove, and
   when it runs.
2. Run the lowest level that reaches the boundary you changed: database,
   Workflow, runner, harness or model.
3. In the pull request (PR), list the levels that did not run, and why.
   "Skipped" and "not run" never count as passed.
4. Tie each result to an evidence record (OpenRig: gate verdict): commit,
   tree state, results, harness versions. If the commit moves, rerun or
   report "not run on this commit".

**In OpenRig:** each row of the level table has a "What it cannot prove"
column (`docs/as-built/test-layers.md:33-60`, doc).

**For Hatchery:** We write these levels down in phase 1 (Proposed,
[P47](../design/decisions.md#p47)). Today only level 1 exists. Level 5 runs on
every PR once a risk test shows Workflow runs locally ([R15](./10-hatchery-plan.md#r15)).

| Level                      | What runs                                                                                 | Proves                                                                                                   | Cannot prove                   | When                           |
| -------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------ |
| 1 Static                   | `pnpm check`, `pnpm typecheck`, `pnpm upstream check`, `pnpm codex-types --check` (exist) | Types, lint, format, vendoring records, generated Codex types                                            | Any runtime behaviour          | Every change                   |
| 2 Unit and Postgres        | `packages/db`, `packages/contracts` and API routes on a real Postgres                     | State machines, `seq`, command receipts                                                                  | Workflow, sandbox, harness     | Every change                   |
| 3 Recorded traffic         | The real adapter replays traffic recorded from each pinned harness                        | The adapter maps real frames to our events                                                               | Timing; new harness versions   | Adapter changes                |
| 4 Runner contract test     | The runner against a fake API and a fake harness fed level 3 recordings                   | The runner's promises                                                                                    | Real harness, real sandbox     | Runner changes                 |
| 5 Scripted-agent tests     | Real API, Postgres, Workflow, runner; a scripted agent; a fake `sandbox.ts`               | Lease, retry, save, restore, planted faults                                                              | Real Vercel Sandbox, harness   | High-risk shared code          |
| 6 The same, in the cloud   | Level 5 on a preview deployment with real Vercel Sandbox and Workflow                     | Vercel behaviour of the kind [R3](../design/12-roadmap.md#r3) and [R6](../design/12-roadmap.md#r6) probe | Real harness, real model       | Release candidate check        |
| 7 Real harness, fake model | A pinned harness in a sandbox, talking to a fake model server                             | What the harness sent; resume, approvals                                                                 | Model decisions; injected keys | Snapshot and release candidate |
| 8 Live-model checks        | A real harness and a real model on named cases                                            | Agent behaviour on those cases                                                                           | Repeatability; overall quality | By hand, on triggers           |

## 2 · How to make a regression test prove it can fail

A test that cannot fail passes forever. In OpenRig #1483, a check never tied
a command to its effect, so it passed whether or not the effect happened.

1. Pick the hostile condition the test creates, such as a lost response. Name
   the planted fault (OpenRig: seeded regression) that makes the system handle
   it wrongly, and the assertion that must then fail.
2. Run healthy, with the fault planted, then healthy again.
3. Accept the test only if the planted run fails at the named assertion. A
   timeout or a setup crash earns no credit.
4. Plant the fault from the test side or in a scratch build. Never ship a
   fault switch in production code.

**In OpenRig:** "A scenario that cannot be shown RED is not delivered"
(`packages/test-system/README.md:51-65`, doc).

**For Hatchery:** Each race case in risk test [R6](../design/12-roadmap.md#r6)
gets a planted fault (Proposed, [P47](../design/decisions.md#p47)).

Risk test code stays throwaway (Decided, [D49](../design/decisions.md#d49)).
So phase 1 rewrites the pairs as lasting scripted-agent tests.

| Hostile condition                                          | Assertion                                                                            | Planted fault                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| The runner resends an event batch after a lost response    | Each `runnerSeq` is stored once; no `seq` repeats                                    | Scratch API build without the duplicate check               |
| The client retries a committed command with its `clientId` | The retry returns the first receipt; one turn exists                                 | Scratch build that skips the receipt lookup                 |
| A runner from an old generation keeps calling              | The API answers `409` and stores nothing                                             | Scratch build that skips the generation check               |
| A change signal is never published                         | The event still reaches the stream within about 2 s                                  | Scratch build without the 2 s Postgres check                |
| The runner dies after the `consumed` ack                   | The turn ends `lost`, is not re-queued, and never runs again                         | With the runner down, the test marks the input not consumed |
| A bundle upload fails once                                 | The next turn waits for the save, unless a session editor or session owner continues | The test marks the turn saved while the upload still fails  |
| A Workflow step creates a sandbox, fails and retries       | One sandbox per activation                                                           | Scratch build that drops the step's idempotency key         |

## 3 · How to mark high-risk shared code and require a test for it

A small diff in shared code breaks things far away. OpenRig #150 stopped
typing into bare shells. It also refused every Claude seat launched with an
explicit permission mode, and that shipped in 0.6.2. CI had no such seat.

1. Keep a short list of high-risk shared code: entry files, what depends on
   them, past failures. Say the list is incomplete.
2. For these entries, review the effect, not only the diff.
3. **Scenario rule:** a PR that touches them adds or extends a scripted-agent
   test with a planted fault. Or it says why it cannot, and what ran instead.
4. Keep a **regression log**: one line per defect that reached a release or
   the release candidate check (OpenRig: the cut), the level that missed it,
   and the test now owed.

**In OpenRig:** the list opens with "this map is not the territory" and ends
with the regression log (`docs/as-built/arteries.md:18-126`, doc).

**For Hatchery:** A first list comes in phase 1 (Proposed,
[P47](../design/decisions.md#p47)). Its entries: session lease, harness input
delivery, event ingest and `seq`, save and restore, requests, harness snapshot
contents, credential delivery, migrations and contracts. Never edit a merged
migration. Test upgrades on a database with history. Our scripted agent
answers each harness input with a fresh nonce. The `consumed` ack comes before
the prompt is sent, so it proves nothing about the harness.

## 4 · How to test the runner and real harnesses, from fakes to live models

A check against a fake protocol passes while the real program does something
else. In OpenRig 0.7.29, a Codex seat relaunched after a fresh launch can
come back in the replaced conversation "while reporting that it resumed".

1. Test the runner's promises with a runner contract test (OpenRig: runner
   conformance check): fake harness, fake API, no model, no cloud.
2. Test each pinned harness version for real, against a fake model server
   that answers from a script and logs the exact bytes it received. Feed it
   synthetic fixtures only.
3. Report each case as pass, fail or not run. An unknown never becomes a
   success. Pin the harness version and package hash with the result.
4. Keep live-model checks (OpenRig: live-model evals) apart. Test the grader
   on canned transcripts first. Run them only on named triggers, and report
   counts with the model and harness version.

**In OpenRig:** the delivery suite runs real Claude Code and Codex against
fake model servers, with pinned versions and executable hashes
(`packages/test-system/delivery/README.md:3-49,118-134`, doc).

**For Hatchery:** Every harness host meets the same contract (Decided,
[D38](../design/decisions.md#d38)). A harness snapshot becomes `ready` only
after both tests pass in a fresh sandbox made from it (Proposed,
[P42](../design/decisions.md#p42)). Never run them in the build sandbox.

Pi comes first. Whether a harness can reach a fake model server inside Vercel
Sandbox is unverified (risk test [R13](./10-hatchery-plan.md#r13)). Live-model
checks start late in phase 1, in a test organization with its own API key and
spend cap (Proposed, [P48](../design/decisions.md#p48)).

## 5 · How to keep docs and release notes honest about what is built

Docs drift, and readers trust them anyway. OpenRig's scenario README says the
delivery suite has "so far" only fake model servers. The folder already
drives real Claude Code and Codex.

1. Keep design docs (the plan) apart from as-built docs (what the code does
   now) and reference docs (what outside authors rely on).
2. Stamp each as-built page with its checked-against commit (OpenRig: source
   stamp). Update it only after you check the source. The code wins.
3. Give release notes a **known limits** section: what happens, when, the
   workaround, and whether it is new. Carry open limits forward until fixed.
4. Add **verification performed**: levels run and not run, versions, repeat
   counts, and what was real or simulated.

**In OpenRig:** each as-built page has a `last-verified-against-source` field
(`docs/as-built/frontmatter-schema.md:23-68`, doc).

**For Hatchery:** Design docs stay in `docs/design/` (Decided,
[D16](../design/decisions.md#d16)) and keep describing the target. Phase 1
adds `docs/as-built/` (Proposed, [P48](../design/decisions.md#p48)).

From the first release members use, `docs/releases/` gets notes (Proposed). A
deploy gets them when it changes contracts, migrations, the runner or the
harness snapshot. They say when a runner or harness change reaches running
sessions: not before the session's next activation, because the harness opens
once per activation (Decided, [D24](../design/decisions.md#d24)).

## 6 · How to give contributing agents rules, and check the mechanical ones

An agent working inside the system it changes can break its own session.
OpenRig warns that stopping the installed daemon "stops the agents running
on it, including you" (doc).

1. Give agents one entry page that maps the other maps: code map, high-risk
   shared code, test levels, decisions, known limits.
2. Ask: which copy are you in? Test in a disposable environment of your own,
   not the deployment your session runs on.
3. Every PR answers: what a person gets, how it was verified, and what you
   were unsure about. A person, not an agent, writes release notes and merges.
4. Turn a rule into a check only when it is mechanical and has failed, or
   would be costly to fail. Each check prints what it scanned. Zero rules
   loaded is a failure, and unknown config keys are rejected.

**In OpenRig:** the leak scanner passes with empty term lists when no rules
file is named (`scripts/leak-guard-rules.mjs:41-55`).

**For Hatchery:** Proposed for phase 1: a "Changing Hatchery" section in
AGENTS.md, and a PR template with the three answers. Agents that change
Hatchery test against a separate deployment (Proposed,
[P48](../design/decisions.md#p48)). Otherwise a test could act as their own
session's runner ([10](../design/10-security.md#the-runners-channel-to-our-api)).

`pnpm upstream check` has the leak scanner's gap today. A missing `brandCheck`
loads zero brand words, and the check passes. Fixing it now is Open
([O25](../design/decisions.md#o25)). Later checks scan for secrets and fail if
no rules load (Proposed, [P47](../design/decisions.md#p47)).

## What we leave behind

- tmux test servers, screen-text recognisers, the port lock and network
  cells: harnesses run headless (Decided, [D36](../design/decisions.md#d36)),
  and each session has its own sandbox (Decided, [D5](../design/decisions.md#d5)).
- Install and portability checks: Hatchery is hosted, with fixed paths.
- A runner conformance kit for outside authors: we write our own adapters.
- The `rig context get` grader: it is tied to OpenRig's context packs.
- Tests that assume one trusted machine: credentials need isolation.

## Decisions needed

These questions are Open. Each shows our leaning.

- Fix `pnpm upstream check` now, before phase 1 ([O25](../design/decisions.md#o25))?
  Leaning: now; it is small and closes a silent pass.
- Should `session.ready` mean "open and able to take harness input"
  ([O19](../design/decisions.md#o19))? Today it means the harness has resumed
  (Decided, [D24](../design/decisions.md#d24)). The restore result would say
  whether it resumed. May a context handoff also follow lost harness session
  files? Leaning: yes to both.
- When do we build the function-hosted Hatchery harness
  ([O15](../design/decisions.md#o15))? Leaning: not before phase 3.
