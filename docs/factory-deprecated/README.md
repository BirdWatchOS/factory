# Factory know-how from OpenRig

> **Deprecated (Decided, [D63](../design/decisions.md#d63)).** On 2026-12-07
> the user moved this folder from `docs/factory/` to
> `docs/factory-deprecated/`. It is kept for reference. Do not build on it,
> cite it as current, or add to it unless the user asks.

Factory is a software factory that uses coding agents, not a coding tool. It
must run many sessions as one system. OpenRig shows how a team (OpenRig: rig)
of coding agents is run as one system. We take its methods, not its machinery.

_OpenRig at commit `448a0f3`, read 2026-12-06. Factory parts are Proposed
unless marked. Nothing in this folder is built (Decided,
[D8](../design/decisions.md#d8)). Until the user decides, the
[design docs](../design/README.md) win over this folder._

_On 2026-12-07 the user removed the architecture this folder builds on, for a
rework (Decided, [D61](../design/decisions.md#d61)). A decision id, risk test
or design doc number written here as plain text, with no link (for example
D27, R6 or 05), names a removed row, test or doc. They are in git at commit
`f78ff77`._

## OpenRig in one minute

- OpenRig is an open-source program that runs on one machine: a daemon with a
  SQLite database, a CLI, a terminal UI and an MCP server.
- A person writes a team template (OpenRig: RigSpec) in YAML. OpenRig builds a
  team of seats from it. A seat is a lasting job with an address.
- Each seat runs a harness (OpenRig: runtime) in tmux: Claude Code, Codex or
  Pi (`README.md:350`, doc). An agent template (OpenRig: AgentSpec) sets it up.
- Each piece of work is a saved row, an assignment (OpenRig: queue item). A
  short work notice (OpenRig: wake) tells a seat to look at it.
- An agent that needs a person records an ask (OpenRig: human ask). Decisions
  collect on one attention list (OpenRig: For You).
- OpenRig ships its own factory team: a lead, an advisor, a builder, QA, a
  designer and two independent reviewers (`README.md:358`, doc).

## The main lesson

Make the work durable first, not the agents. The first useful factory is a
person leading builder sessions and an independent review session on one
project ([10](./10-factory-plan.md#the-first-useful-factory)). Teams wait
until that factory fails in a way someone can name (Proposed, [P33](../design/decisions.md#p33)).

## Twelve rules (Proposed)

1. **Work is a record before it is a message.** A work notice only points at it ([03](./03-work-and-handoffs.md) method 1).
2. **Every assignment ends with a reason.** A `completed` turn is not finished work ([03](./03-work-and-handoffs.md) method 2).
3. **Passing work on is one transaction.** The same retry id with a different body is refused ([03](./03-work-and-handoffs.md) method 3).
4. **The job is not the conversation.** A replaced session can no longer act ([02](./02-team-design.md) method 1, [03](./03-work-and-handoffs.md) method 4).
5. **Waiting is a hold (OpenRig: park) that names what ends it.** Watch by events, not a clock ([03](./03-work-and-handoffs.md) method 5).
6. **A question to a person is a record.** It outlives the turn, and the answer comes back as an ordinary message ([08](./08-people-and-agents.md) method 2).
7. **Every report admits "unknown".** Started is not resumed, and sent is not done ([04](./04-keeping-work-alive.md) methods 1 and 2, [05](./05-running-agents.md) method 4).
8. **Offer only what something enforces.** Prove each capability, gate each permission mode, and store nothing unread ([05](./05-running-agents.md) methods 1 and 5, [02](./02-team-design.md) method 6).
9. **Evidence names one commit.** "Accepted" is computed, and whoever built the work cannot review it ([07](./07-delivery-process.md) methods 3 and 4).
10. **Start light.** Add a seat or more process only for a reason you can name. Only a person raises the rigour ([02](./02-team-design.md) method 2, [07](./07-delivery-process.md) method 1).
11. **Briefings come from pinned, versioned sources.** Never replay one into a resumed conversation ([06](./06-knowledge-and-context.md) methods 1 and 2).
12. **A test must show it can fail.** Say which test levels (OpenRig: test layers) did not run ([09](./09-building-the-factory.md) methods 1 and 2).

## Reading order

Short on time? Read this page and chapter [10](./10-factory-plan.md).

| #   | Doc                                                    | The question it answers                                                                  |
| --- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| 01  | [Words](./01-words.md)                                 | What is each OpenRig idea called in Factory?                                             |
| 02  | [Designing a team](./02-team-design.md)                | How do we keep the job apart from the conversation? Is a sub-team (OpenRig: pod) needed? |
| 03  | [Moving work](./03-work-and-handoffs.md)               | How does work pass between sessions, end with a reason, and wait without loss?           |
| 04  | [Keeping work alive](./04-keeping-work-alive.md)       | How does work survive crashes, replaced sessions and full context windows?               |
| 05  | [Running agents](./05-running-agents.md)               | How do we drive four harnesses so that each report is true?                              |
| 06  | [Knowledge and context](./06-knowledge-and-context.md) | What does each session read first, and how do lessons (OpenRig: lore) stay few?          |
| 07  | [From idea to merged change](./07-delivery-process.md) | How does an idea become a reviewed, merged change with little process?                   |
| 08  | [People in the loop](./08-people-and-agents.md)        | How do people stay in control without watching every session?                            |
| 09  | [Building the factory](./09-building-the-factory.md)   | How do we change Factory safely when agents write most of the changes?                   |
| 10  | [What Factory takes](./10-factory-plan.md)             | What do we build, in what order, and what must the user decide?                          |

## Figures

Mermaid sources are in [images/src/](./images/src/). Render them from
`docs/factory-deprecated/images` with the [design docs command](../design/README.md#diagrams).

- [factory-layer.png](./images/factory-layer.png): new Postgres rows, a build session, a review session and one PR. In [10](./10-factory-plan.md#the-first-useful-factory).
- [team-model.png](./images/team-model.png): a seat, the seat's current session (OpenRig: occupant), activations and harness sessions. In [02](./02-team-design.md), method 1.
- [assignment-lifecycle.png](./images/assignment-lifecycle.png): one assignment from start to its close-out (OpenRig: hot-potato closure). In [03](./03-work-and-handoffs.md#the-short-version).
- [restore-results.png](./images/restore-results.png): how one activation reaches its restore result (OpenRig: restore status). In [04](./04-keeping-work-alive.md), method 1.
- [delivery-flow.png](./images/delivery-flow.png): the delivery loop: build, review on one commit, fix, merge. In [07](./07-delivery-process.md#the-delivery-loop-at-a-glance).

## How to read the ids

D, P and O ids link to their row in [decisions](../design/decisions.md):
Decided, Proposed and Open. R ids link to a risk test. Chapter 10 lists the
new [proposals](./10-factory-plan.md#new-proposals),
[open questions](./10-factory-plan.md#open-questions) and
[risk tests](./10-factory-plan.md#risk-tests-to-add).

## Sources

- **OpenRig:** <https://github.com/mvschwarz/openrig> at commit `448a0f3`
  (v0.7.29, Apache-2.0), read 2026-12-06, also in
  [references](../design/references.md). Citations are `path:line` in that
  repo, and "doc" means read in its docs, not its code.
- **How it was checked:** Codex readers and fact-checks against the source.
  Chapter outlines were challenged against Factory's decisions.
- **Names:** team, team guidelines (OpenRig: culture) and task (OpenRig: slice)
  are the user's decision (Decided, [D55](../design/decisions.md#d55)). Every
  other name is Proposed ([01](./01-words.md)).
