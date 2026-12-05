# Decisions

One list of everything decided, proposed and still open. When a Proposed or
Open item is settled, move it to **Decided**, add the date, and fix the doc
that describes it.

## Decided (by the user)

| # | Decision | Date | Doc |
| --- | --- | --- | --- |
| D1 | Rebuild, not reverse-engineer: take good parts of T3 Code (UI, harness abstraction, durable backend ideas) into our own design. | 2026-12-05 | [00](./00-vision.md), [03](./03-t3code-study.md) |
| D2 | Web app first (likely a static page); mobile and desktop later. | 2026-12-05 | [09](./09-webapp.md) |
| D3 | Server = Vercel Functions + Vercel Workflow, calling Vercel Sandbox. | 2026-12-05 | [01](./01-architecture.md), [06](./06-orchestration.md) |
| D4 | Harnesses (Claude Code, Codex, Pi, Antigravity) are installed in the sandbox and run natively. | 2026-12-05 | [05](./05-harness-adapters.md) |
| D5 | One sandbox per session. A new session's sandbox starts from a snapshot with the harnesses installed. | 2026-12-05 | [04](./04-sandbox-lifecycle.md) |
| D6 | The harness's session files are captured from the sandbox and brought back into a new sandbox when the session is active again. | 2026-12-05 | [04](./04-sandbox-lifecycle.md) |
| D7 | Code taken from T3 Code is copied by a script, with the T3 Code commit stored so later upstream changes can be diffed and brought over. | 2026-12-05 | [11](./11-upstream-vendoring.md) |
| D8 | This phase is documentation only. Building comes later. | 2026-12-05 | — |
| D9 | The server runs on its own: work continues with no client attached; reopening a session shows what is happening. | 2026-12-05 | [00](./00-vision.md), [08](./08-api-and-streaming.md) |
| D10 | The whole project runs on Postgres, including which session goes with which sandbox. | 2026-12-05 | [07](./07-data-model.md) |
| D11 | Users can open sessions from anywhere and collaborate on them. | 2026-12-05 | [00](./00-vision.md), [10](./10-security.md) |
| D12 | Users use their own provider accounts / API keys; we store them and bring them to the sandbox. | 2026-12-05 | [13](./13-provider-accounts.md) |
| D13 | A user can add several provider accounts. An invalid key prompts the user to sign in again. | 2026-12-05 | [13](./13-provider-accounts.md) |
| D14 | The web app is built with **TanStack Start**. | 2026-12-05 | [09](./09-webapp.md) |
| D15 | Wherever the provider supports it, users add a provider **account** (sign in). Otherwise they add an **API key**. "Supports" includes the provider's terms: today that means API key for Claude Code, account or key for Codex, Antigravity and Pi (per model provider). | 2026-12-05 | [13](./13-provider-accounts.md) |
| D16 | The first plan lives in `docs/first-plan/`. The repo has a root `AGENTS.md`. | 2026-12-05 | [README](./README.md) |
| D17 | Redis can be used whenever we need it. (Postgres stays the record, D10: Redis holds only signals and short-lived state.) | 2026-12-05 | [15](./15-realtime-transport.md#redis-doorbells) |
| D18 | Redis is **Upstash Redis**. | 2026-12-05 | [15](./15-realtime-transport.md#redis-doorbells) |
| D19 | Authentication uses **Better Auth**. | 2026-12-05 | [10](./10-security.md#user-sign-in-and-access) |
| D20 | **Redis doorbells** from phase 1. Every write path that appends events or makes an inbox row deliverable (API routes and workflow steps alike, through one helper in `packages/db`) publishes a hint on Upstash after it commits: `ses:<id>:events` or `ses:<id>:inbox`. SSE streams and the runner's inbox long-poll wake at once and read Postgres. A 2 s Postgres check stays as the safety net, and a failed publish never fails a write. Closes O11. | 2026-12-05 | [15](./15-realtime-transport.md#redis-doorbells) |

## Proposed (our recommendation; needs a yes)

| # | Proposal | Doc |
| --- | --- | --- |
| P1 | Session bundles (harness files + git bundle + manifest) captured at **every turn end**, stored in Blob, are the source of truth. Vercel persistent sandboxes / Drives are at most a later cache. | [04](./04-sandbox-lifecycle.md) |
| P2 | Fixed paths in every sandbox (`/vercel/sandbox/workspace`, `/vercel/sandbox/home/<harness>`), so native files with absolute paths stay valid. | [04](./04-sandbox-lifecycle.md) |
| P3 | Layered images: base image → golden snapshot (per region) → project snapshot (phase 2) → session bundle. | [04](./04-sandbox-lifecycle.md) |
| P4 | Warm window: keep a sandbox up for `idleTtl` (10 min default) after a turn. | [04](./04-sandbox-lifecycle.md) |
| P5 | A **runner** in the sandbox drives the harness; the control plane talks only to the runner, over outgoing HTTPS (events out, inbox long-poll). | [05](./05-harness-adapters.md) |
| P6 | One workflow run per **activation** (one sandbox lifetime). | [06](./06-orchestration.md) |
| P7 | Lost turns are not auto-retried; the user retries, with a "check what was done" prompt. | [06](./06-orchestration.md) |
| P8 | Small transactional outbox + cron sweeper guarantees workflow wake-ups. | [06](./06-orchestration.md) |
| P9 | Live stream = SSE that tails the Postgres `events` table by `seq`; not Workflow streams. | [08](./08-api-and-streaming.md) |
| P10 | Whole-entity item upserts + offset-based text appends; command output kept out of the event log. | [05](./05-harness-adapters.md), [08](./08-api-and-streaming.md) |
| P11 | Turn completion and settlement are separate milestones; the next turn waits for settlement, unless a member chooses to continue without it. | [07](./07-data-model.md) |
| P12 | API keys reach the harness through **firewall credentials brokering**; the raw key never enters the sandbox. | [10](./10-security.md) |
| P13 | Provider keys stored with **envelope encryption** in Postgres; the cloud KMS is reached from Vercel by OIDC (no stored cloud keys). Which key store: O6. | [13](./13-provider-accounts.md) |
| P14 | A shared session runs on one account (its creator's by default), shown in the header. | [10](./10-security.md) |
| P15 | Repo access through a GitHub App, installation tokens brokered by the firewall; agents push only `hatchery/*` branches. | [10](./10-security.md) |
| P16 | Neon Postgres + Drizzle. Private blob storage; which store: O9. | [07](./07-data-model.md) |
| P17 | Harness order: Claude Code → Codex → Pi → Antigravity. | [05](./05-harness-adapters.md) |
| P18 | Vendoring by file-level **slices**, `manifest.jsonc` + `lock.json` per upstream, 3-way merge on sync. | [11](./11-upstream-vendoring.md) |
| P19 | Write thin adapters; do not vendor T3 Code's adapters (~117k lines). | [03](./03-t3code-study.md) |
| P20 | Sign in with GitHub through Better Auth (D19); roles `owner` / `editor` / `viewer` per session. | [10](./10-security.md) |
| P21 | Region `iad1` for phase 1 (close to model APIs). | [04](./04-sandbox-lifecycle.md) |
| P22 | Vercel Pro plan (24 h sandbox sessions, lifecycle webhooks, 800 s Functions). | [04](./04-sandbox-lifecycle.md) |
| P23 | No WebSocket in phase 1: commands are `POST`s, live updates are SSE, the runner uses outgoing HTTPS. The wire contract (`StreamFrame`, `Command`) stays transport-agnostic so a WebSocket can be added later. | [15](./15-realtime-transport.md) |
| P24 | Only the API assigns the session `seq`. The runner numbers every event with a `runnerSeq` per activation; the API drops events it already has. | [08](./08-api-and-streaming.md#who-assigns-seq) |
| P25 | Fast path: a message to a warm, idle sandbox (exact guard in 06, under the session-row lock) starts its turn in the message transaction; the workflow adopts the turn afterwards and stops only through `beginStop`, under the same lock. | [06](./06-orchestration.md#waking-a-session) |

## Open (needs a decision)

| # | Question | Options | Leaning | Doc |
| --- | --- | --- | --- | --- |
| O2 | Contract / schema library | Zod · Effect Schema (T3 Code) | Zod; Effect only inside vendored protocol code | [08](./08-api-and-streaming.md) |
| O3 | Codex / ACP protocol code | Write our own · vendor `effect-codex-app-server` / `effect-acp` · official SDKs if they exist | Check official SDKs first | [05](./05-harness-adapters.md) |
| O5 | Shared sessions: whose API key runs a collaborator's turn? (Account logins are personal: never shared, per provider terms.) | Session owner's key (with permission) · each author's own | Owner's | [10](./10-security.md) |
| O6 | Key store | AWS KMS envelope · WorkOS Vault · GCP KMS | AWS KMS | [13](./13-provider-accounts.md) |
| O7 | Build on Vercel `durable-harness` instead of our runner? | Our runner · durable-harness (beta/experimental) | Our runner; recheck before building | [06](./06-orchestration.md) |
| O8 | Use Sandcastle as a dependency, copy parts, or ideas only? | Engine · dependency in the runner · vendor small pieces · ideas only | Vendor small pieces (Vercel exec fixes, `TextDeltaBuffer`, session path utils) as a second upstream | [14](./14-sandcastle-study.md) |
| O9 | Blob store | Vercel Blob · S3 / R2 | Vercel Blob | [04](./04-sandbox-lifecycle.md) |
| O10 | Who are the users after phase 1? | Internal team only · other teams / customers | — | [00](./00-vision.md) |
| O12 | Ask Anthropic to approve Claude account login in Hatchery? | Ask · stay on API keys | Stay on API keys; ask only if users need it | [13](./13-provider-accounts.md) |
| O13 | Codex account login for a hosted service: is OpenAI's open-source token-sharing flow enough, or do we need a partner client ID? | Open-source flow · request a client ID | Ask OpenAI before shipping | [13](./13-provider-accounts.md) |
| O14 | When to add a WebSocket, and where it ends | Never · interactive terminal via a WebSocket on `apps/server` + Redis · via a relay both sides dial out to (Durable Objects, Ably, Rivet) | Only when spike S9 or a terminal feature needs it. With Redis allowed (D17), a WebSocket on `apps/server` + Redis needs no new vendor; compare it with a relay then. | [15](./15-realtime-transport.md#when-we-would-add-a-websocket-open-o14) |
