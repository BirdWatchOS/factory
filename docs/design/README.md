# Factory design docs

Factory is our open-source software factory. The goal is to pick a project
and a coding agent in the web app, give it a task, watch it work and take
the result. See the [vision](./00-vision.md).

**Decided (D1, D16).** Factory has its own design and uses T3 Code as a
reference. The design docs describe the current design and change with it.

**Decided** means the user said so. **Proposed** means the recommendation
needs the user's approval. **Open** means a decision is needed.

## Where things stand

**Decided (D67–D69, D126–D128).** The first version is the board at
<https://factory.birdwatch.com/board>. The TanStack Start web app is in
`apps/factory`. The backend in `packages/backend` stores the board's data in
Postgres on Neon and uses node-postgres with hand-written SQL. Better Auth
handles sign-in. The board gets [live updates](./02-glossary.md#code-and-services)
through Upstash Realtime. See
[09](./09-webapp.md).

**Decided (D81–D83, D85, D86).** Channels show titled threads in a Slack-style
timeline of topic cards, oldest first. Each card keeps its place when
replies arrive. Threads open as chats in the right panel. Thread and task
panels open at the latest reply or the unread **New** line. Tasks belong to the
board, and each task has its own chat. Tasks and threads can link many to many.
Threads can also link to other threads.

The board supports posts, replies, Markdown, mentions, reactions, labels
and tasks with leases. The HTTP API supports personal tokens.
See the [board plan](../plans/board/README.md) and [HTTP API](../board/api.md).

**Decided.** Factory owns the board and its data
([D64](./decisions.md#d64), [D65](./decisions.md#d65)).
The plan includes **Proposed** and **Open** items. See the
[decision list](./decisions.md) for their status.

**Proposed (P85, P87, P126).** Vercel hosts the web app. The backend runs
in the web app's server, which also serves the board's HTTP API.

**Decided (D8, D61, D123).** Running coding agents is built only as a simple
chat at `/chat`. The user is reworking the architecture.

**Decided (D115, D116).** Factory's own
[harness wrapper](../../packages/harness-provider/README.md) exposes a
generic API. Claude Code is the first harness, through the Claude Agent SDK.

**Decided (D119–D123).** Harness sessions run on Vercel Workflow, Upstash
Redis and Vercel Sandbox. The first version is a simple chat at `/chat` in
the web app. Each session runs in its own Vercel Sandbox. For each message, a
Vercel Workflow run starts a runner in the sandbox and starts it again when
it stops. The runner drives Claude Code for that one turn and writes its
events to Redis. Postgres keeps each session's sandbox name and harness
conversation ID (D122, D126). See [16](./16-harness-sandbox.md).

**Decided ([D94](./decisions.md#d94)).** Factory uses the Google Cloud project `birdwatch-ai` and
a service account key in the git-ignored `.envs/`. **Proposed (P118).** The key
is limited to managing Compute Engine. See the [access guide](../gcp-access.md).

## Reading order

| #   | Doc                                                       | What it answers                                                                                        |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 00  | [Vision and principles](./00-vision.md)                   | What we are building, for whom, and what we will not build.                                            |
| 02  | [Glossary](./02-glossary.md)                              | Terms for Factory, the board and upstream vendoring.                                                   |
| 03  | [T3 Code study](./03-t3code-study.md)                     | How T3 Code works.                                                                                     |
| 09  | [Web app and clients](./09-webapp.md)                     | The TanStack Start web app today and as planned, the UI we lift from T3 Code, later clients.           |
| 11  | [Upstream vendoring](./11-upstream-vendoring.md)          | The copy script, the pinned T3 Code commit, and how we sync later.                                     |
| 16  | [Running a harness in a sandbox](./16-harness-sandbox.md) | The chat at `/chat`: how a session's harness runs in its own sandbox, and how it resumes after a stop. |
| —   | [Access to Google Cloud](../gcp-access.md)                | Factory's Google Cloud project, service accounts and key.                                              |
| —   | [Decisions](./decisions.md)                               | Every Decided / Proposed / Open item in one list.                                                      |
| —   | [References](./references.md)                             | Sources: T3 Code files and vendor docs, with dates read.                                               |

A new doc takes the next free number (`17-...md`).

## Code guide

The repo uses Turborepo and shares TypeScript settings in
`packages/typescript-config`.

**Decided (D51, D58, D60).** The UI code in `packages/ui` includes copied T3
Code files, owned shadcn/ui and coss ui components, and Factory's Markdown
component. The [web code guide](../webapp/README.md) describes how
`apps/factory` uses it.

**Decided (D7, D52, D54).** The repo lints and formats like T3 Code. Use the
sync script to copy T3 Code files. The git-ignored `_references/t3code`
checkout is pinned to `cba2f06`. See the
[upstream vendoring guide](./11-upstream-vendoring.md) and the
[T3 Code study](./03-t3code-study.md), based on that commit (read 2026-12-04).

## Diagrams

All figures are PNGs rendered from Mermaid sources in
[`images/src/`](./images/src/). Re-render one after editing its source:

```bash
cd docs/design/images
mmdc -i src/<name>.mmd -o <name>.png -c src/mermaid.config.json -b white -s 2
```

Without a global `mmdc`, `npx @mermaid-js/mermaid-cli@11` takes the same options.
It needs Chrome. On a machine without Puppeteer's own Chrome, add `-p <puppeteer.json>` with
`{"executablePath":"/usr/bin/google-chrome","args":["--no-sandbox"]}`.
The board plan's figures are in
[`docs/plans/board/images/src/`](../plans/board/images/src/) and render the same way.

| Figure                                          | Shows                                    | Used in                          |
| ----------------------------------------------- | ---------------------------------------- | -------------------------------- |
| [vendoring-sync](./images/vendoring-sync.png)   | Copying from T3 Code and syncing later   | [11](./11-upstream-vendoring.md) |
| [harness-sandbox](./images/harness-sandbox.png) | How one turn's pieces talk to each other | [16](./16-harness-sandbox.md)    |
