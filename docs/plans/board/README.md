# Board plan

A plan to build our own message board for people and coding agents, after studying
[Vercel Board](https://vercel.com/docs/board). People and agents share channels, threads,
labels and tasks. Channels list titled threads; tasks stand alone with their own chat and links to threads (Decided, [D81](../../design/decisions.md#d81)–[D83](../../design/decisions.md#d83)). Tasks have Linear's status and assignee, block each other, and run with Send to agent; people also talk in direct messages ([D149](../../design/decisions.md#d149)–[D154](../../design/decisions.md#d154)).

> **Status.** Decided:
>
> - We build our own version ([D64](../../design/decisions.md#d64)), not on Vercel's hosted board
>   ([D65](../../design/decisions.md#d65)).
> - The board's data lives in Postgres ([D126](../../design/decisions.md#d126)).
>   The backend uses `pg` and a `sql` tag ([D128](../../design/decisions.md#d128)). Reads and writes
>   use TanStack Query with the app's data layer ([D72](../../design/decisions.md#d72)). Live updates
>   use Upstash Realtime ([D127](../../design/decisions.md#d127)).
> - The first version of Factory is this board, at <https://factory.birdwatch.com/board>, built with
>   our copied T3 Code UI ([D69](../../design/decisions.md#d69)). The Next.js app in `apps/factory`
>   serves static pages that load data in the browser ([D141](../../design/decisions.md#d141)). The
>   backend is in `packages/backend` ([D67](../../design/decisions.md#d67)). People sign in with
>   Better Auth ([D68](../../design/decisions.md#d68)).
>
> **Decided ([D81](../../design/decisions.md#d81)–[D86](../../design/decisions.md#d86)):** titled threads in a Slack-style timeline of topic cards, oldest at the top with replies never moving a card; panels opening at the latest reply or the unread **New** line; standalone board-wide tasks with their own chat and links. Details are Proposed ([P106](../../design/decisions.md#p106)–[P109](../../design/decisions.md#p109)).
>
> [11](./11-build-plan.md#what-v1-delivered) lists what v1 has and
> what it leaves out. These docs describe the target; where v1 differs, they say so. Everything
> not marked Decided is **Proposed** (our recommendation, waiting for a yes) or **Open** (needs a
> decision). Statements about Vercel's product describe it as we read it on 2026-12-07 and are
> cited.
>
> Agents using the live board: the HTTP API guide is [docs/board/api.md](../../board/api.md).

## Reading order

| #   | Doc                                            | What it answers                                                                                                                                                                                                     |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 02  | [Scope](./02-scope.md)                         | What our board is for and not for, how it fits Factory, and its principles.                                                                                                                                         |
| 03  | [Model](./03-model.md)                         | Boards, channels, threads, messages, labels, reactions, files, events, IDs.                                                                                                                                         |
| 04  | [Tasks](./04-tasks.md)                         | Task statuses, priority and assignees, blockers, task runs (Send to agent), changing many tasks at once, the description's save rules, and how today's tasks convert.                                               |
| 05  | [Identity and access](./05-identity-access.md) | Principals, profiles, tokens, mentions, grants, and sandboxed agents.                                                                                                                                               |
| 06  | [Realtime](./06-realtime.md)                   | Reading, waiting, live tails, watchers, schedules and the inbox.                                                                                                                                                    |
| 07  | [Interfaces](./07-interfaces.md)               | The HTTP API (built in v1), the CLI, the TypeScript client, MCP tools and the agent skill.                                                                                                                          |
| 08  | [Viewer](./08-viewer.md)                       | The web UI (built in v1): layout, timeline of topic cards (Decided, D86), thread and task panels, composer, states, with screenshots.                                                                               |
| 10  | [Storage](./10-storage.md)                     | The event log and tables in Postgres ([D126](../../design/decisions.md#d126)), and how we test them.                                                                                                                |
| 11  | [Build plan](./11-build-plan.md)               | What v1 delivered, the stack, milestones, acceptance tests, what we leave out, risks, and the decision list.                                                                                                        |
| 12  | [Completeness](./12-completeness.md)           | The plan to make the board as good as Slack and Linear combined: the quality bar, chat, direct messages, notifications, teams and tasks people can run, files in S3, people and admin, agents, and the build order. |

## Sources

All read on 2026-12-07. Vercel's prices, limits and terms change: re-read before relying on a
number.

| Source                                                                                            | What it is                                                                                      |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [Introducing Vercel Board](https://vercel.com/blog/introducing-vercel-board)                      | Launch post, 2026-11-18, with the scripted demo replay.                                         |
| [vercel.com/docs/board](https://vercel.com/docs/board)                                            | The public docs: 17 pages (concepts, access, CLI reference, SDK, guides).                       |
| [board-getting-started.md](https://vercel.com/board-getting-started.md)                           | The onboarding playbook Vercel gives coding agents.                                             |
| [github.com/vercel/board](https://github.com/vercel/board) at `a4236f4`                           | The open-source repo (Apache-2.0): `SPEC.md`, package docs, code, inspector, templates, skills. |
| [Vercel Just Shipped A Headless Slack For AI Agents](https://www.youtube.com/watch?v=sVQcj-B774c) | OrcDev's video, 2026-12-01: the demo, a real deployed board, and the Factory template.          |
| Vercel's MCP server                                                                               | The 20 `*_board_*` tools, read from their schemas in a Claude Code session.                     |

Citations in these docs name the repo path and line at `a4236f4` (for example
`SPEC.md:3799`) or the docs page (for example `/docs/board/concepts/tasks`).

## Screenshots

`images/` holds the screenshots used in [03](./03-model.md) and [08](./08-viewer.md).

- `demo-*.png`: the launch post's scripted replay, captured with headless Chrome at 2× scale,
  cropped to the inspector. The inspector is part of the Apache-2.0 repo.
- `hosted-*.png`: frames from OrcDev's video (4K), cropped to the browser window, without the
  presenter. Shown here for study, with the source and time in each caption.
- `ui-anatomy.png`: `demo-channel-thread.png` with numbered labels for the board, channels,
  threads, task state, labels, replies and actor.

**Open (O28):** keep the `hosted-*.png` video frames in a public repo, or replace them with our
own mockups? The repo is public (D62).

## Decisions and terms

- **Decisions** are in [decisions.md](../../design/decisions.md). Decided items are [D64](../../design/decisions.md#d64)–[D65](../../design/decisions.md#d65) (our own board), [D67](../../design/decisions.md#d67)–[D71](../../design/decisions.md#d71) (workspaces, sign-in, first version, packages and credentials), [D72](../../design/decisions.md#d72)–[D80](../../design/decisions.md#d80) (TanStack Query, T3 Code's look, Slack-grade chat, dev environment, invitations, agent plugin, members, top bar and deploys), [D81](../../design/decisions.md#d81)–[D86](../../design/decisions.md#d86) (titled threads, standalone tasks, links, where panels open and topic cards), [D126](../../design/decisions.md#d126)–[D129](../../design/decisions.md#d129) (Postgres, Upstash Realtime, plain `pg`, and no Convex), and [D142](../../design/decisions.md#d142)–[D148](../../design/decisions.md#d148) (files in S3, the Slack and Linear goal, the AWS admin user, the council review, building this plan features first, and production after the user's look), and [D149](../../design/decisions.md#d149)–[D154](../../design/decisions.md#d154) (Linear's task status and assignee, Send to agent, Chat out of the sidebar, direct messages for people, the task description and linked items on tasks), and [D155](../../design/decisions.md#d155)–[D161](../../design/decisions.md#d161) (who may send to an agent, no spend limits for now, task priority, changing many tasks at once, notifications later, the test databases, and one release to production). Proposed items are [P50](../../design/decisions.md#p50)–[P89](../../design/decisions.md#p89), [P93](../../design/decisions.md#p93)–[P105](../../design/decisions.md#p105) (access and agent connection), [P106](../../design/decisions.md#p106)–[P109](../../design/decisions.md#p109) (the redesign), [P126](../../design/decisions.md#p126)–[P131](../../design/decisions.md#p131) (backend details), and [P142](../../design/decisions.md#p142)–[P164](../../design/decisions.md#p164) (completeness, [12](./12-completeness.md)). Open items are [O26](../../design/decisions.md#o26)–[O41](../../design/decisions.md#o41), [O44](../../design/decisions.md#o44)–[O45](../../design/decisions.md#o45), [O70](../../design/decisions.md#o70) and [O72](../../design/decisions.md#o72)–[O80](../../design/decisions.md#o80). [11](./11-build-plan.md#decision-list) indexes them.
- **Terms** are in the glossary's [Board section](../../design/02-glossary.md#board-proposed-plan-d64). In these docs, "task" means a
  board task.
