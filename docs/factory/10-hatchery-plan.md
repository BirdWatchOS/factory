# 10 · What Hatchery takes

This chapter gathers chapters [02](./02-team-design.md) to
[09](./09-building-the-factory.md) into one plan. It names the few new things
Hatchery needs, puts them in order, and lists what the user must decide.

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are
Proposed unless marked._

## The answer

Hatchery becomes a factory by making the **work** durable, not the agents. A
piece of work is a saved record before anyone hears about it, and it ends with
a stated reason. Hatchery's design already has the hard parts OpenRig built by
hand: one Postgres for everything and a server that runs on its own (Decided),
and a saved session bundle after every turn that ran (Proposed). So the first
useful factory is small: a person leads, builder sessions build, and an independent
review session checks one commit. Teams (OpenRig: rigs), seats and process
templates (OpenRig: workflow specs) come later, each only after that factory
fails in a way someone can name (Proposed, [P33](../design/decisions.md#p33)).
We take OpenRig's methods, not its [machinery](#what-we-do-not-copy).

## The first useful factory

It works on one project, and it is [steps 3a to 3c](#the-plan-in-order):

- **A person leads.** A member creates the work, answers questions and merges.
- **Builder sessions build.** One build session per piece of work, with one PR.
- **An independent review session checks** one exact commit it did not build.

The names team, team guidelines (OpenRig: culture) and task (OpenRig: slice)
are Decided ([D55](../design/decisions.md#d55)). The other names are Proposed
in [01](./01-words.md). These are the new things, all Proposed:

| Name                                        | What it is                                                                                                                                                 | Stored as                                             | Step                           |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------ |
| Agent template (OpenRig: AgentSpec)         | A versioned job package: instructions, skills, preferred harness and model. No permission mode                                                             | `agent_templates`, `agent_template_versions`          | [3a](#step-3a)                 |
| Task                                        | The piece of work: task brief, acceptance criteria (OpenRig: proof contract), requester and delivery result. The brief and criteria are fixed once created | `tasks`                                               | [3b](#step-3b)                 |
| Assignment (OpenRig: queue item)            | One session's part of a task: build, review or fix. One session holds it, and it ends with a close-out reason (OpenRig: hot-potato closure)                | `assignments`, `task_transitions`                     | [3b](#step-3b)                 |
| Work notice (OpenRig: wake)                 | Not a new record: an ordinary message and queued turn that only points at the assignment                                                                   | `harness_inputs`, `turns`, `outbox`                   | [3b](#step-3b)                 |
| Ask (OpenRig: human ask)                    | A question to a person that outlives the turn: `pending`, `resolved` or `cancelled`                                                                        | `asks`                                                | [3b](#step-3b)                 |
| Attention list (OpenRig: attention surface) | A read over existing records: what needs a person now                                                                                                      | No table                                              | phase 2, [3b](#step-3b)        |
| Agent tools                                 | Five tools on the injected MCP server: `task_show`, `task_handoff`, `task_close`, `ask_person`, `record_verdict`                                           | No table                                              | [3b](#step-3b), [3c](#step-3c) |
| Verdict (OpenRig: proof judgment)           | An append-only accept or reject by a review session, bound to one candidate commit (OpenRig: `candidate_sha`)                                              | `verdicts`                                            | [3c](#step-3c)                 |
| Briefing; lessons (OpenRig: lore)           | The context a session gets, built and hashed; what sessions of one agent template learned                                                                  | `briefings`, `knowledge_items`, `knowledge_revisions` | phase 2, [3e](#step-3e)        |

These rows are moved by API transactions. Vercel Workflow gains no new run: a
handoff wakes the next session through the existing outbox.

![Diagram of the factory layer. A member calls the API in the control plane. The API writes new factory rows beside today's rows in Postgres in one transaction, then starts sessionActivation, which creates a build session sandbox and a review session sandbox. Both runners talk to the API. The build session pushes a candidate commit to GitHub, the review session fetches it, the API reads CI, and a member with merge rights merges the pull request.](./images/factory-layer.png)

_The factory layer: new Postgres rows, a build session, a review session, one PR._

## One task, start to finish

The rules for each step are in the new proposals ([list](#new-proposals)).

1. **A member creates a task** for the agent template "builder". One
   transaction writes the task, assignment 1, a new session and its first message.
2. **The build session starts.** The runner places the agent template in the
   harness home and reports its restore result (OpenRig: restore status): `fresh`.
3. **The agent asks a person.** `ask_person` writes an ask and puts assignment
   1 on hold (OpenRig: park). The session stops when idle, so no sandbox waits.
4. **The member answers** from the attention list. One transaction stores the
   answer, releases the hold and queues a message that wakes the session.
5. **The agent hands off.** It pushes its `hatchery/*` branch and calls
   `task_handoff`. Assignment 1 closes, and a review opens in a new session.
6. **The reviewer records a verdict** on the candidate commit. A reject sends a
   fix back to the build session, up to the task's assignment limit.
7. **A person merges.** "Accepted" needs the latest review to accept the PR's
   head commit, and green CI on that commit. The requester then records the
   delivery result.
8. **Dropped work reaches a person.** Say a turn ends while its session holds
   an open assignment that is not on hold, and no other turn is queued. After
   `completed`, one follow-up notice goes out; a second miss goes to the
   attention list. After `interrupted` or `cancelled`, nothing. After `failed`
   or `lost`, straight to the attention list.

## What we do not copy

Each "instead" is Proposed unless it says Decided.

- **tmux, pane scraping and typing guards**: built for terminal screens;
  instead headless harnesses (Decided, [D36](../design/decisions.md#d36)).
- **A local daemon, SQLite and `PROGRESS.md` files**: one machine holds the
  truth; instead rows in Postgres (Decided, [D10](../design/decisions.md#d10)).
- **A coordinator agent (OpenRig: operator) woken on a clock**: paid turns just
  to watch; instead the control plane reacts to events, and a person leads.
- **Long-lived seat sessions and supervised changeover (OpenRig: apprentice
  handover)**: costly terminal starts; instead one build session per task.
- **Team restore points (OpenRig: rig snapshots) and auto-restart (OpenRig:
  keep_alive)**: truth lives in tmux and files; instead Postgres, always current.
- **Relationships (OpenRig: edges) and sub-team (OpenRig: pod) policies**:
  promises nothing keeps; instead store nothing until a feature reads it.
- **A default "permit" when nobody can be asked**: a gate must fail closed
  (Decided, [D32](../design/decisions.md#d32)); instead requests wait.

## The plan, in order

Every step is Proposed and needs the user's yes. Nothing here is built: this
phase is docs only, apart from vendoring tooling and code preparation (Decided,
[D8](../design/decisions.md#d8)).

- **Phase 0 · Risk tests.** Extend five existing tests
  ([list](#risk-tests-to-add)). Run [R13](#r13) for Pi before the harness
  snapshot check. The other new tests wait for the step that needs them.
- **Phase 1 · Honest single sessions**, with no factory feature:
  - every launch says what it opened ([P40](../design/decisions.md#p40)), and
    recovery has limits ([P41](../design/decisions.md#p41));
  - Pi's capabilities are proven first ([P42](../design/decisions.md#p42)),
    with an environment allow-list and a credential precedence check;
  - one restore check function; context readings tied to one harness session;
  - no one-shot "unattended" path (design [05](../design/05-harness-adapters.md));
  - tests that prove they can fail ([P47](../design/decisions.md#p47)), and
    honest docs and releases ([P48](../design/decisions.md#p48)).
- **Phase 2 · More harnesses and real work:** the context-handoff recap
  ([P45](../design/decisions.md#p45)), a "Needs you" filter, a restore preview
  route, Claude Code and Codex contract checks, and the planned PR flow with CI.

Phase 3 comes in this order (Proposed, [P33](../design/decisions.md#p33)). Each
step starts only when the one before it is in use.

| Step                   | What                                                                                                                                                                                                                                                                                             | Start when                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| <a id="step-3a"></a>3a | Agent templates and role delivery ([P43](../design/decisions.md#p43); [02](./02-team-design.md) method 4, [05](./05-running-agents.md) method 6)                                                                                                                                                 | [R11](#r11) passes                                                                                         |
| <a id="step-3b"></a>3b | Tasks a member creates; assignments, close-outs and handoffs; work notices; asks and holds on them; the "needs action" attention list; four agent tools, with work-loop instructions ([03](./03-work-and-handoffs.md) methods 1 to 5, [08](./08-people-and-agents.md) methods 1 to 3)            | [R12](#r12) passes, and the open questions on author, credential, session roles and wider risk are settled |
| <a id="step-3c"></a>3c | Review on one commit: the candidate commit, `record_verdict`, the independence check, the review page. Light only ([P44](../design/decisions.md#p44); [07](./07-delivery-process.md) methods 3 and 4)                                                                                            | The phase 2 PR flow is in use                                                                              |
| <a id="step-3d"></a>3d | Work no person starts: triggers that create tasks, reminders (OpenRig: timers) and watches, delegated sub-sessions through `task_create` ([03](./03-work-and-handoffs.md) method 5)                                                                                                              | 3c is in use, and [O24](../design/decisions.md#o24) is settled                                             |
| <a id="step-3e"></a>3e | Lessons and visible re-briefing (OpenRig: refocus). Briefings are pinned per session ([P46](../design/decisions.md#p46); [06](./06-knowledge-and-context.md) methods 1, 2 and 5)                                                                                                                 | 3a and 3b are in use                                                                                       |
| <a id="step-3f"></a>3f | Teams and seats: team guidelines, claims, the launch plan, a team view, changeover notes (OpenRig: `RECAP.md`). Sub-teams stay optional and out of the first team design ([02](./02-team-design.md), [04](./04-keeping-work-alive.md) method 5, [08](./08-people-and-agents.md) methods 5 and 6) | A named failure of 3a to 3c: a job needs a lasting address, settings and lessons across many tasks         |
| <a id="step-3g"></a>3g | Process templates ([03](./03-work-and-handoffs.md) method 6)                                                                                                                                                                                                                                     | The same stages have run by hand several times, likely for releases                                        |

**The injected MCP server** gets only these five tools at first. No PR tools:
the PR flow stays a control-plane action. A CI log reader comes only if
builders need it. `request_secret` first needs its own security check. Reading
another session is Open ([O22](../design/decisions.md#o22)).

**Later**, each for a named need: care levels and evidence records (OpenRig:
proof drops), task brief versions, a spend limit, delivery batches (OpenRig:
waves), team export (OpenRig: RigBundle), seat pools and outside notices.

## New proposals

Each is one yes or no for the user.

- **Phase 3 comes in a fixed order** ([P33](../design/decisions.md#p33)):
  templates, tasks, review; then triggers, lessons, teams, process templates.
- **A task, split into assignments** ([P34](../design/decisions.md#p34)): each
  is one session's part, closed with a reason. Claims come only with seats.
- **One build session per task** ([P35](../design/decisions.md#p35)): build and
  fix share one branch and PR; each review gets a new session.
- **Work moves in single transactions** ([P36](../design/decisions.md#p36)):
  each handoff, hold and close-out is one transaction. It is fenced by the
  holding session's id and also stages the work notice. Close-out reasons:
  `done`, `handed_off`, `declined`, `cancelled`, `replaced`, `failed`.
- **An ask is its own record** ([P37](../design/decisions.md#p37)): apart from
  requests, and never edited: a changed question is a new ask. It holds the
  assignment. The first valid answer wins, and a different later answer gets
  `409`. The answer and its reply message are stored together.
- **The attention list is a read** ([P38](../design/decisions.md#p38)): over
  pending asks and requests, failed sessions, lost turns, invalid credentials
  and tasks at their limit. It has no table, and it says when a source could
  not be read. Phase 2 ships a "Needs you" filter.
- **Agent tools are work tools only** ([P39](../design/decisions.md#p39)): they
  use the runner token and act only on the calling session's open assignment,
  with receipts per session. None answer requests or asks, change modes or
  credentials, or start or stop sessions.
- **Every launch says what it opened** ([P40](../design/decisions.md#p40)): from
  phase 1. `session.ready` carries a launch id, the effective model and the
  restore result: `fresh`, `resumed`, `resumed_older_bundle` or
  `context_handoff` with a reason. A mismatched or unconfirmed resume stops the
  activation and never starts fresh silently.
- **Automatic recovery has limits** ([P41](../design/decisions.md#p41)): from
  phase 1. Three activations that never reach `ready` (waits of 1, 2 and 4
  minutes) make a session `failed`. The budget resets only when an activation
  reaches `ready` and its first turn ends other than `lost`. `failed` sessions
  are never re-woken, and a stop cancels queued turns. Runner health is
  `alive`, `dead` or `unknown`. Only the sandbox provider can report `dead`.
- **Capabilities are proven before they are offered**
  ([P42](../design/decisions.md#p42)): each is `supported`, `not_supported` or
  `not_checked`. A harness version is offered, and its harness snapshot becomes
  `ready`, only after two checks pass in a fresh sandbox: the runner contract
  test and a run against a fake model server. Results are kept per pin.
- **Agent templates and role delivery** ([P43](../design/decisions.md#p43)):
  versions never change, and each session pins one. No permission mode. At each
  activation the runner places them in the harness home, never the workspace
  or session bundles, and records what it placed. Harness and model come from
  the session first, then the template, the project, then Pi.
- **Review on one commit** ([P44](../design/decisions.md#p44)): verdicts only
  from a session that never built, fixed or pushed; a person merges.
- **The context-handoff recap comes from the timeline**
  ([P45](../design/decisions.md#p45)): from phase 2. It reads `items` up to the
  last saved turn, and names a later lost turn without replaying it. It has a
  count and size limit and shows where it was cut, with a link to the full
  record. The agent answers its current-state check first.
- **Briefings and lessons** ([P46](../design/decisions.md#p46)): in
  [step 3e](#step-3e). Briefings are built from hashed pieces and pinned per
  session. A missing required piece rejects the command, and nothing is cut
  silently. Lessons are kept per project and agent template, in stages
  `draft`, `accepted`, `superseded` and `retired`. A lesson becomes a repo rule
  only by PR.
- **Tests that prove they can fail** ([P47](../design/decisions.md#p47)): from
  phase 1. Test levels are written down, and every race test has a planted bug
  it must catch. High-risk shared code keeps a regression log. Merged
  migrations never change. Secret scans fail if no rules load. Scenarios run
  on every PR, and a real-Vercel set on release candidates.
- **Honest docs, releases and test setups** ([P48](../design/decisions.md#p48)):
  from phase 1. As-built docs name the commit they were checked against.
  Deploys that change contracts, migrations, the runner or the harness snapshot
  get release notes with known limits. Live-model checks run only in a test
  organization with its own API key and spend cap. Agents test Hatchery
  changes on a separate deployment.

## Open questions

Only the user can settle these. The leaning is our recommendation.

- **Who is the author of input the factory sends?**
  ([O16](../design/decisions.md#o16)) Leaning: the member the factory acts for.
- **Which credential runs turns no member sent?**
  ([O17](../design/decisions.md#o17)) Leaning: API keys only.
- **May a session start from a commit other than the default-branch tip?**
  ([O18](../design/decisions.md#o18)) Leaning: no; keep the base-commit rule.
- **May `session.ready` mean "open", and may lost files start a handoff?**
  ([O19](../design/decisions.md#o19)) Leaning: yes to both, visibly.
- **Add a `compact` input, and hand off when a full window cannot compact?**
  ([O20](../design/decisions.md#o20)) Leaning: not for the first factory.
- **Who holds session roles on factory sessions, and who answers asks?**
  ([O21](../design/decisions.md#o21)) Leaning: copy the task's roles. The
  requester holds `owner`, and members with `editor` may answer asks too. Wider
  acts wait for the step that brings them.
- **May an agent read another session?** ([O22](../design/decisions.md#o22))
  Leaning: tasks, evidence links and summaries only.
- **Accept that agent tools let a hijacked agent put text before another?**
  ([O23](../design/decisions.md#o23)) Leaning: yes, with four limits. Show the
  sender, treat the text as untrusted, set a cap per session, and reach people
  only through asks.
- **How does a session nobody watches handle an approval?**
  ([O24](../design/decisions.md#o24)) Leaning: the request waits on the
  attention list with its deadline. The user picks the hold time.
- **Harden `pnpm upstream check` now?** ([O25](../design/decisions.md#o25))
  Fail on an empty brand-word list, reject unknown manifest keys, and print the
  word count. Leaning: now; an empty list checks nothing today.

## Decided items a proposal would bend

Only the user can change a Decided item.

| Decided item                                                                                                                                                     | What would change                                                                                                                                                    | Open question                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Members collaborate on sessions ([D11](../design/decisions.md#d11)); `AGENTS.md` rule 4 reads it as "every message records its author"                           | Input the factory sends has no member pressing send                                                                                                                  | [O16](../design/decisions.md#o16)                                    |
| Harness input is what members send ([D42](../design/decisions.md#d42))                                                                                           | Input the factory sends; a `compact` input kind                                                                                                                      | [O16](../design/decisions.md#o16), [O20](../design/decisions.md#o20) |
| Access comes only from a session role ([D27](../design/decisions.md#d27))                                                                                        | Factory sessions need roles; asks span a task; agents may read other sessions                                                                                        | [O21](../design/decisions.md#o21), [O22](../design/decisions.md#o22) |
| `session.ready` means the harness has resumed ([D24](../design/decisions.md#d24))                                                                                | Reword it; also hand off after lost files or a full window                                                                                                           | [O19](../design/decisions.md#o19), [O20](../design/decisions.md#o20) |
| The base commit is the default-branch tip ([D46](../design/decisions.md#d46))                                                                                    | Sessions that start from another commit. The leaning keeps the rule: one build session per task                                                                      | [O18](../design/decisions.md#o18)                                    |
| A permission mode needs a gate that fails closed ([D32](../design/decisions.md#d32))                                                                             | When nobody watches, refuse a launch whose effective mode differs from the one requested                                                                             | [O24](../design/decisions.md#o24)                                    |
| Account login wherever the provider supports it ([D15](../design/decisions.md#d15))                                                                              | Unattended turns would run on API keys only                                                                                                                          | [O17](../design/decisions.md#o17)                                    |
| Docs only, except vendoring tooling and code preparation ([D8](../design/decisions.md#d8), [D51](../design/decisions.md#d51), [D60](../design/decisions.md#d60)) | No conflict: `sync.ts` is vendoring tooling. Listed because hardening it changes code nobody asked to change. Other behavior code starts with the phase 0 risk tests | [O25](../design/decisions.md#o25)                                    |

## Risk tests to add

All five are Proposed. The first ten risk tests are in the
[roadmap](../design/12-roadmap.md#r1).

- <a id="r11"></a>**R11 · Role and skill placement**: where each harness loads
  instructions and skills from, and whether they survive resume and compaction.
  Done when a fresh session shows the instruction took effect, with nothing
  written to the workspace.
- <a id="r12"></a>**R12 · Agent tools from the sandbox**: whether each harness's
  agent can call an MCP server on `apps/server` over HTTPS (Pi through a
  generated extension). Does the runner token the firewall adds reach those
  calls? Done when one call per harness succeeds, and a call from a replaced
  session gets `409`.
- <a id="r13"></a>**R13 · Fake model server**: whether each pinned harness can
  talk to a loopback fake model server in a Vercel Sandbox that logs the exact
  requests. Done when Pi runs a scripted turn with no provider key.
- <a id="r14"></a>**R14 · Workspace overrides**: which repo files can widen a
  harness's permissions or change its credential source. Can the adapter read
  back the effective mode and credential source after open? Done when each
  harness has a list of override files and a check that refuses them. Claude
  Code's settings lock is Proposed ([P50](../design/decisions.md#p50)).
- <a id="r15"></a>**R15 · Workflow across deploys and locally**: does an
  in-flight Workflow run keep running on the deployment that started it after
  a new deploy? Can Workflow run locally for scripted scenarios? Done when a
  test answers both.

Changes to existing risk tests (Proposed):

- **Resume round trips** ([R1](../design/12-roadmap.md#r1),
  [R2](../design/12-roadmap.md#r2)): a wrong harness session id must fail loudly.
- **Pi** ([R10](../design/12-roadmap.md#r10)): the same, plus first-launch
  warnings and a compact command with a completion event.
- **Injected keys** ([R5](../design/12-roadmap.md#r5)): check first-launch warnings.
- **Workflow wake pattern** ([R6](../design/12-roadmap.md#r6)): a planted bug
  for each race case; a runner that dies between turns; the re-wake budget; a
  stop that cancels queued turns.

## Doc changes

- **Done on 2026-12-06:** [D55](../design/decisions.md#d55), the new proposals
  and the open questions are rows in [decisions](../design/decisions.md). Every
  row there now has its own link anchor.
- **Also done:** a "Factory" section in the
  [glossary](../design/02-glossary.md#factory-proposed-names-d55), the OpenRig
  entry in [references](../design/references.md), and pointers in the
  [design README](../design/README.md) and [AGENTS.md](../../AGENTS.md).
- **On yes:** a new design doc, `16-factory-layer.md`, holds the first useful
  factory and this plan, with a row in the README reading order.
- **On yes, other design docs change:** the data model, API, web app and
  [roadmap](../design/12-roadmap.md) get the new tables, routes, pages and order;
  the sandbox, harness and orchestration docs get the restore and recovery rules;
  the security and credential docs get the agent-tool and credential rules.
- **When the user settles an item,** the new D item replaces the old text in
  place ([table](#decided-items-a-proposal-would-bend)).
