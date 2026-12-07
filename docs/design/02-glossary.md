# 02 · Glossary

Every term this project uses is defined here, once. Other docs use the term and link
here. **Every term says plainly what the thing is (D35).** When a name stops
fitting, rename it and add the old name to [former names](#former-names).

The architecture's terms were removed with the architecture on 2026-12-07
(D61). The factory terms below may still name a removed decision row.
Everything removed is in git at commit `f78ff77`.

## Copying from upstream

| Term              | Meaning                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Upstream**      | A project whose code we expect to keep syncing with the sync script (Decided, D59). Today only T3 Code. Small helpers from other projects are rewritten with `// After <repo>@<sha> <path>` links (Decided, D59). See [vendoring](./11-upstream-vendoring.md).                                                                                    |
| **Vendoring**     | Copying upstream files into our repo with the sync script. The upstream commit is recorded per file set in `vendor/<upstream>/lock.json`.                                                                                                                                                                                                         |
| **File set**      | A named set of upstream files that we copy and sync together, for example `ui-primitives` (T3 Code's button, dialog and menu components). Each file set records the upstream commit it came from. (D50)                                                                                                                                           |
| **Sync script**   | `scripts/upstream/sync.ts` (`pnpm upstream`), the only way to copy or sync vendored code. Built (D51), with more file sets prepared under D60; both are exceptions to D8.                                                                                                                                                                         |
| **Owned copy**    | Code copied once from a component registry (shadcn/ui or coss ui), then ours to edit, with no sync. Provenance and every edit go in `packages/ui/src/components/NOTES.md`. (Decided, D58)                                                                                                                                                         |
| **Stand-in**      | Our own small module that vendored files import in place of an upstream file or package we do not copy (manifest keys `replacements` and `importMap`). Example: `cn` in `packages/ui/src/lib/utils.ts` stands in for T3 Code's `lib/utils.ts`.                                                                                                    |
| **Pristine file** | A vendored file we have not edited: its hash equals the copy hash in the lock, or it equals the upstream file at the pinned commit after today's transforms. Any other vendored file on disk is **modified**. A sync replaces a pristine file and 3-way merges a modified one. See [vendoring](./11-upstream-vendoring.md#lockjson-what-we-took). |

## Factory (Proposed; names D55)

Words for the factory layer, from the study of OpenRig. The factory layer is
Proposed ([10-factory-plan](../factory/10-factory-plan.md)). The names team,
team guidelines and task are Decided (D55); the other names are Proposed. The
full OpenRig-to-Factory list is in [01-words](../factory/01-words.md).

| Term                           | Meaning                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Team**                       | A named set of agent seats that work together, made from a team template. Never write "team member": a member is a person (D27). Name Decided (D55); teams are Proposed (step 3f). See [02-team-design](../factory/02-team-design.md).                                                                                           |
| **Seat**                       | A lasting position in a team, with its own settings, held by one session at a time (a `team_seats` row). Never called a member. Proposed (step 3f). See [02-team-design](../factory/02-team-design.md).                                                                                                                          |
| **The seat's current session** | The one session holding a seat now (`team_seats.current_session_id`). Always write it in full: a bare "current session" reads as the session open on screen. Proposed (step 3f). See [02-team-design](../factory/02-team-design.md).                                                                                             |
| **Team template**              | The written, versioned definition of a team: its seats, their agent templates, relationships and team guidelines. Proposed (step 3f). See [02-team-design](../factory/02-team-design.md).                                                                                                                                        |
| **Agent template**             | A reusable, versioned definition of one kind of agent: instructions, skills, and a preferred harness and model, with no permission mode. Proposed (P43, step 3a). See [02-team-design](../factory/02-team-design.md) and [05-running-agents](../factory/05-running-agents.md).                                                   |
| **Team guidelines**            | Written guidance every seat in a team reads about how to work together. Advice, not enforced. Name Decided (D55); team guidelines are Proposed (step 3f). See [02-team-design](../factory/02-team-design.md).                                                                                                                    |
| **Task**                       | A bounded piece of work with a task brief and acceptance criteria, taken from brief to an accepted change (a `tasks` row). A member who "gives an agent a task" in an ordinary session creates no task. Name Decided (D55); the record is Proposed (P34, step 3b). See [07-delivery-process](../factory/07-delivery-process.md). |
| **Task brief**                 | The task's own text: the requester's words, settled decisions, and a reading list pinned at a commit. It is one piece of what a session is given to read. Proposed (P34). See [07-delivery-process](../factory/07-delivery-process.md).                                                                                          |
| **Assignment**                 | One session's part of a task (build, review or fix), held by exactly one session and closed with a close-out reason (an `assignments` row). Proposed (P34, step 3b). See [03-work-and-handoffs](../factory/03-work-and-handoffs.md).                                                                                             |
| **Close-out**                  | How an assignment ends, always with a close-out reason: `done`, `handed_off`, `declined`, `cancelled`, `replaced` or `failed`. A turn outcome never closes an assignment. Proposed (P36). See [03-work-and-handoffs](../factory/03-work-and-handoffs.md).                                                                        |
| **Work handoff**               | Closing one assignment and opening the next in one transaction. Not a context handoff, which starts a new harness session inside the same session (D24). Proposed (P36). See [03-work-and-handoffs](../factory/03-work-and-handoffs.md).                                                                                         |
| **Work notice**                | An ordinary message plus a queued turn whose text only points a session at its assignment. Not a record, never a steer, and not waking a session (starting an activation). Proposed (P36). See [03-work-and-handoffs](../factory/03-work-and-handoffs.md).                                                                       |
| **Hold**                       | An assignment set aside on purpose until a named thing happens, such as an ask being answered ("on hold, waiting on …"). Proposed (P36). See [03-work-and-handoffs](../factory/03-work-and-handoffs.md).                                                                                                                         |
| **Ask**                        | A question to a person that outlives the turn and the session that asked it: `pending`, `resolved` or `cancelled`. Not a request, which ends with its turn (D45). Proposed (P37, step 3b). See [08-people-and-agents](../factory/08-people-and-agents.md).                                                                       |
| **Attention list**             | What needs a person ("needs action"), kept apart from what they should know ("update"). A read over existing records, with no table of its own. Proposed (P38; a "Needs you" filter in phase 2). See [08-people-and-agents](../factory/08-people-and-agents.md).                                                                 |
| **Candidate commit**           | The exact pushed commit on a `factory/*` branch that a review assignment checks. Evidence and verdicts name it. Proposed (P44, step 3c). See [07-delivery-process](../factory/07-delivery-process.md).                                                                                                                           |
| **Verdict**                    | A reviewer's accept or reject, with a reason, bound to one candidate commit and never edited. Not an approval, which is a request (D45). Proposed (P44, step 3c). See [07-delivery-process](../factory/07-delivery-process.md).                                                                                                  |
| **Restore result**             | What one activation's restore achieved, reported on `session.ready`: `fresh`, `resumed`, `resumed_older_bundle`, or `context_handoff` with a reason. Not an outcome, which belongs to a turn (D25). Proposed (P40, phase 1; see O19). See [04-keeping-work-alive](../factory/04-keeping-work-alive.md).                          |

## Former names

Renamed on 2026-12-05 so each name says what the thing is (D35). The project
itself was renamed on 2026-12-07 (D62).

| Former name                | Now                                      |
| -------------------------- | ---------------------------------------- |
| slice, `slices`, `--slice` | file set, `fileSets`, `--file-set` (D50) |
| Hatchery, `@hatchery/*`    | Factory, `@birdwatch/factory-*` (D62)    |
