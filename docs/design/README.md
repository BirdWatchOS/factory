# Factory design docs

Factory is our open-source software factory. A person opens a web app, picks a project
and a coding agent, and gives it a task. They watch it work, answer its
questions, and take the result ([vision](./00-vision.md)).

We learn from T3 Code (`_references/t3code`), an open-source GUI for coding
agents. We do not port it. We take its good parts and rebuild them in our own
design (D1).

These docs describe the whole system and stay with the project: when the
design changes, they change with it (D16).

> Status: design only (D8), with exceptions for vendoring tooling and its first
> copy (D51), and UI code preparation without product features (D60). Prepared
> code is `packages/ui`. `apps/webapp` stays the Next.js scaffold; the
> TanStack Start migration (D14) is requested separately. **Decided (D61):**
> the architecture is being reworked. Its docs, diagrams, server and runner
> code, and decisions were removed on 2026-12-07; they are in git at commit
> `f78ff77`. Every statement is marked **Decided** (the user said so),
> **Proposed** (our recommendation, waiting for a yes), or **Open** (needs a
> decision).

## Reading order

| #   | Doc                                              | What it answers                                                                      |
| --- | ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| 00  | [Vision and principles](./00-vision.md)          | What we are building, for whom, and what we will not build.                          |
| 02  | [Glossary](./02-glossary.md)                     | The words we use for copying from upstream, for the factory, and for the board plan. |
| 03  | [T3 Code study](./03-t3code-study.md)            | How T3 Code works.                                                                   |
| 09  | [Web app and clients](./09-webapp.md)            | The TanStack Start web app, the UI we lift from T3 Code, later clients.              |
| 11  | [Upstream vendoring](./11-upstream-vendoring.md) | The copy script, the pinned T3 Code commit, and how we sync later.                   |
| —   | [Decisions](./decisions.md)                      | Every Decided / Proposed / Open item in one list.                                    |
| —   | [References](./references.md)                    | Sources: T3 Code files and vendor docs, with dates read.                             |

The numbers have gaps: 01, 04–08, 10 and 12–15 were the architecture docs
removed by D61. A new doc still takes the next free number (`16-...md`).

What we learned from OpenRig about running many agents as one system, and
the factory layer, are in
[docs/factory-deprecated](../factory-deprecated/README.md). That study is
deprecated (Decided, [D63](./decisions.md#d63)) and kept for reference only.

Our own message board for people and coding agents has its own plan, beside these docs:
[docs/plans/board](../plans/board/README.md). Building it is Decided
([D64](./decisions.md#d64)), and so is keeping its data in our own storage
([D65](./decisions.md#d65)). The rest of the plan is Proposed (P50–P84) and Open (O26–O38).

## Code guide

**Decided (D60):** the prepared UI code has its own guide, beside these design
docs: [web code](../webapp/README.md). It describes the code as it is today;
these docs describe the target.

## Diagrams

All figures are PNGs rendered from Mermaid sources in
[`images/src/`](./images/src/). Re-render one after editing its source:

```bash
cd docs/design/images
mmdc -i src/<name>.mmd -o <name>.png -c src/mermaid.config.json -b white -s 2
```

| Figure                                        | Shows                                  | Used in                          |
| --------------------------------------------- | -------------------------------------- | -------------------------------- |
| [vendoring-sync](./images/vendoring-sync.png) | Copying from T3 Code and syncing later | [11](./11-upstream-vendoring.md) |

## Where things stand (2026-12-07)

- The repo is a Turborepo: `apps/webapp` (Next.js 16 today; moves to TanStack
  Start, D14), `apps/server` (the Next.js 16 hello-world scaffold), `packages/ui`
  (copied T3 Code UI files, owned shadcn/ui and coss ui copies, and the UI
  libraries: D51, D58, D60) and `packages/typescript-config`.
- **Decided (D61):** the architecture is being reworked by the user, together
  with the code copied from T3 Code that goes with it.
- The repo lints and formats like T3 Code (D54). Code from T3 Code is copied
  only with the sync script (D7, D52).
- T3 Code is checked out at `_references/t3code`, commit `cba2f06`
  (2026-12-04). That folder is git-ignored.
