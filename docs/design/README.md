# Factory design docs

Factory is our open-source software factory. A person opens a web app, picks a project
and a coding agent, and gives it a task. They watch it work, answer its
questions, and take the result ([vision](./00-vision.md)).

We learn from T3 Code (`_references/t3code`), an open-source GUI for coding
agents. We take its good parts and rebuild them in our own design (Decided, D1),
except the verbatim copy at `/code` (Decided, D96).

These docs describe the whole system and stay with the project: when the
design changes, they change with it (D16).

> Status: the first version is built (2026-12-07). It is the board, at
> `https://factory.birdwatch.com/board` (Decided, D69): the TanStack Start web
> app in `apps/factory`, with Convex as its backend and database (D66, D67)
> and Better Auth for sign-in (D68). **Decided (D81–D86, 2026-12-08):** channels
> show titled threads as a Slack-style timeline of topic cards, oldest at the top.
> Replies never move a card. Thread and task panels open at the latest reply or the unread **New** line.
> Tasks stand alone, linked to roots; old tasks move out of channels.
> **Decided (D95–D110, 2026-12-10):** T3 Code runs at `/code`, with servers added
> from Settings in one click. The front end is part of Factory; T3 Code's backend runs on each
> server. Each person signs their own server in to GitHub and to Claude Code or Codex, adds
> GitHub repos to it as projects, and starts each session in a project. The verbatim copy has
> our overlay and patches, and keeps T3's name and look. Other details are Proposed (P119, P120,
> P122, P124, P126–P137). Open: the trademark question (O53) and three questions about
> servers (O54–O57). See [docs/code](../code/README.md).
> Apart from `/code`, the rest of Factory, running coding agents in sessions, is still design only (D8).
> **Decided (D61):** the architecture
> is being reworked. Its docs, diagrams, server and runner code, and decisions
> were removed on 2026-12-07; they are in git at commit `f78ff77`.
> **Decided (D113, 2026-12-12):** unused code, plans and docs were removed, among them the
> deprecated factory study and the agent machines plan; they are in git at commit `017b9b5`.
> Every statement is marked **Decided** (the user said so), **Proposed** (our
> recommendation, waiting for a yes), or **Open** (needs a decision).

## Reading order

| #   | Doc                                              | What it answers                                                                                                   |
| --- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 00  | [Vision and principles](./00-vision.md)          | What we are building, for whom, and what we will not build.                                                       |
| 02  | [Glossary](./02-glossary.md)                     | The words we use for copying from upstream, for code servers, for the factory, the board plan and agent machines. |
| 03  | [T3 Code study](./03-t3code-study.md)            | How T3 Code works.                                                                                                |
| 09  | [Web app and clients](./09-webapp.md)            | The TanStack Start web app today and as planned, the UI we lift from T3 Code, later clients.                      |
| 11  | [Upstream vendoring](./11-upstream-vendoring.md) | The copy script, the pinned T3 Code commit, and how we sync later.                                                |
| —   | [Decisions](./decisions.md)                      | Every Decided / Proposed / Open item in one list.                                                                 |
| —   | [References](./references.md)                    | Sources: T3 Code files and vendor docs, with dates read.                                                          |

The numbers have gaps: 01, 04–08, 10 and 12–15 were the architecture docs
removed by D61. A new doc still takes the next free number (`16-...md`).

What we learned from OpenRig about running many agents as one system, and the factory layer,
was a study in `docs/factory-deprecated/`. It was deprecated (Decided,
[D63](./decisions.md#d63)) and removed on 2026-12-12 (Decided, [D113](./decisions.md#d113)). It is
in git at commit `017b9b5`:
[the factory study](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/factory-deprecated/README.md).

Our own message board for people and coding agents has its own plan, beside these docs:
[docs/plans/board](../plans/board/README.md). Building it is Decided
([D64](./decisions.md#d64)), its data lives in Convex
([D66](./decisions.md#d66), which replaced the storage part of
[D65](./decisions.md#d65)), and its first version is built
([D69](./decisions.md#d69)). The board's HTTP API as built is in
[docs/board/api.md](../board/api.md). The rest of the plan is Proposed
(P50–P89) and Open (O26–O44).

Running coding agents on our own cloud machines, one per person on Google Compute Engine, had
its own plan, written on 2026-12-09 at the user's request. The code servers built on 2026-12-10
took another shape (systemd and no idle stop, D105), so the plan was unused and was removed on
2026-12-12 (Decided, [D113](./decisions.md#d113)). It is in git at commit `017b9b5`:
[the agent machines plan](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/README.md).
Its rows stay: Proposed ([P110](./decisions.md#p110)–[P118](./decisions.md#p118)) and Open
([O48](./decisions.md#o48)–[O52](./decisions.md#o52)). Access to Google Cloud is Decided
([D94](./decisions.md#d94)): the project `birdwatch-ai` and a service account key in the
git-ignored `.envs/`, as [docs/code/gcp-access.md](../code/gcp-access.md) describes. T3 Code's
server runs as it is, with our patches (Decided, [D96](./decisions.md#d96), settling O47).

T3 Code at `/code`, its copy, servers with their sign-ins and projects, and cloud accounts are
documented in [docs/code](../code/README.md) (Decided, D95–D110; other details Proposed, P119,
P120, P122, P124 and P126–P137; Open: the trademark, O53, and three questions about servers,
O54–O57).

## Code guide

**Decided (D60):** the UI code in `packages/ui` has its own guide, beside
these design docs: [web code](../webapp/README.md). It describes the code as it
is today, and how `apps/factory` uses it; these docs describe the target.

## Diagrams

All figures are PNGs rendered from Mermaid sources in
[`images/src/`](./images/src/). Re-render one after editing its source:

```bash
cd docs/design/images
mmdc -i src/<name>.mmd -o <name>.png -c src/mermaid.config.json -b white -s 2
```

Without a global `mmdc`, `npx @mermaid-js/mermaid-cli@11` takes the same options. It needs a
Chrome. On a machine without Puppeteer's own Chrome, add `-p <puppeteer.json>` with
`{"executablePath":"/usr/bin/google-chrome","args":["--no-sandbox"]}` (this worked on
2026-12-07). The board plan's figures are in
[`docs/plans/board/images/src/`](../plans/board/images/src/) and render the same way.

| Figure                                        | Shows                                  | Used in                          |
| --------------------------------------------- | -------------------------------------- | -------------------------------- |
| [vendoring-sync](./images/vendoring-sync.png) | Copying from T3 Code and syncing later | [11](./11-upstream-vendoring.md) |

## Where things stand (2026-12-07)

- The repo is a Turborepo: `apps/factory` (the TanStack Start web app, D67),
  `packages/backend` (the Convex code, deployed to the production Convex
  deployment, D66, D67), `packages/ui` (copied T3 Code UI files, owned
  shadcn/ui and coss ui copies, our `Markdown` component, and the UI
  libraries: D51, D58, D60) and `packages/typescript-config`.
- The board runs at `https://factory.birdwatch.com/board` (D69). It was
  checked live on 2026-12-07: sign-in, posts, replies, Markdown, mentions,
  reactions, labels, board tasks from creation to completion, lease expiry,
  and the HTTP API with a personal token. Hosting on Vercel is Proposed
  (P85).
- **Decided (D61):** the architecture is being reworked by the user, together
  with the code copied from T3 Code that goes with it.
- The repo lints and formats like T3 Code (D54). Code from T3 Code is copied
  only with the sync script (D7, D52).
- T3 Code is checked out at `_references/t3code`, commit `cba2f06`
  (2026-12-04). That folder is git-ignored.
