# 12 · Roadmap

**Proposed.** Phases are ordered by risk: prove the hard, unknown parts first
(native resume after restore, cold start, detached processes), then build the
product around them.

## Phase 0 · Spikes (prove the risky parts)

Throwaway code in `spikes/`. Each spike ends with a short write-up in
`docs/spikes/` and an update to the doc it affects.

| # | Spike | Question | Done when |
| --- | --- | --- | --- |
| S1 | **Resume round trip: Claude Code** | Which files must we capture so `resume` works in a brand-new sandbox? | Turn 3 in sandbox B remembers turns 1–2 from sandbox A, using only the bundle. Allow-list written down. |
| S2 | **Resume round trip: Codex** | Same, with `thread/resume`. Does the state SQLite matter? | Same as S1. |
| S3 | **Detached runner survives** | Does a `runCommand({ detached: true })` process keep running across workflow steps and Function exits? Does `command.logs()` replay from the start? | A runner keeps a harness alive for 30 minutes while three separate steps check on it. |
| S4 | **Cold start budget** | Golden snapshot → runner ready → clone a real repo → install → first token. | Timings for one small and one large Birdwatch repo. Decides whether phase 2 project snapshots are needed. |
| S5 | **Brokered keys** | Do `claude` and `codex` start with a placeholder key and work when the firewall adds the real header? | A turn succeeds; `env` inside the sandbox shows only the placeholder. |
| S6 | **Workflow wake pattern** | `createHook` + `resumeHook` + `sleep` race; two concurrent starts; message during stop. | No lost or duplicated turns in a scripted race test. |
| S7 | **Account login** | Codex: does our server-side ChatGPT OAuth plus `auth.command` broker work in a sandbox? Pi and Antigravity: does the CLI log in inside a login sandbox, and can we lift out the auth file and reuse it in a second sandbox? | One turn per harness runs on a stored account login in a fresh sandbox. (Claude Code is excluded: API key only, see [13](./13-provider-accounts.md).) |
| S8 | **TanStack Start as static SPA** | Does SPA mode deploy to Vercel as plain static files, and do auth cookies work against `apps/server`? | Shell served, deep links work, a signed-in request reaches the API. See [09](./09-webapp.md#spike-s8-before-building). |
| S9 | **Latency and transport** | With SSE, the inbox long-poll and the Redis doorbell (and without the doorbell, for comparison): how long from `POST /messages` to the harness, from `POST /interrupt` to the harness, and from a harness token to the screen, on a warm sandbox? Also: several tabs plus commands over HTTP/1.1 (dev) and HTTP/2 (prod); frames and pings flushed at once through Vercel's proxy and compression; session-row lock contention under fast batches; Upstash: subscriber connections across instance suspension and recycling, against the plan limit; bells per second and how they are billed; SSE reads per second with 100 viewers on one busy session (read window and shared read per instance). | Measured numbers. They decide whether we ever need a WebSocket (O14). See [15](./15-realtime-transport.md#latency-we-expect-estimates-not-measured). |

## Phase 1 · One person, one harness, end to end

Goal: a team member opens the web app, starts a Claude Code session on a
Birdwatch repo, closes the tab, reopens it on another device, and sees the
agent's work continue. Next day, the session wakes and resumes natively.

- `packages/contracts`, `packages/db` (Drizzle + Neon), `packages/runner`,
  `packages/client-core`.
- GitHub sign-in through Better Auth (D19); one workspace; session sharing
  with `owner` / `viewer`.
- Provider accounts: account sign-in where the provider supports it, API keys
  otherwise (D15); KMS envelope encryption; several per user; `needs_login`
  flow. ([13](./13-provider-accounts.md))
- Golden snapshot build workflow, one region.
- `sessionActivation` workflow: create, restore, turn loop, idle stop.
- Runner: Claude Code adapter, events out, inbox in, bundle capture at turn
  end, restore.
- API: snapshot, SSE events, send, interrupt, answer requests.
- Upstash Redis doorbells for SSE streams and the inbox long-poll (D20).
- Web app: sidebar, timeline, composer, approvals, per-turn diff.
- Vendoring script with the `ui-primitives` and `diff-viewer` slices.

**Not in phase 1:** Codex/Pi/Antigravity, project snapshots, PR creation,
MCP tools, mobile/desktop.

## Phase 2 · More harnesses and real work

- Codex adapter (app-server), then Pi.
- `editor` role: collaborators send messages and answer approvals.
- PR flow: push `hatchery/*` branch, open PR, read CI status.
- `hatchery.json` in repos: setup script, idle time, default harness.
- Project snapshots if S4 says cold start is too slow.
- Lifecycle webhooks wired to the workflow.
- Retention and cleanup workflows.

## Phase 3 · Factory features

- Antigravity adapter.
- Token broker for Codex account logins.
- Injected MCP server for agents: PR tools, CI logs, `request_secret`,
  read another session.
- Scheduled and triggered sessions (issue labeled → session starts), on
  Vercel Workflow.
- Delegated sub-sessions (one session starts others).
- Desktop shell; then mobile.

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| A harness cannot resume from restored files (paths, versions, SQLite) | Core promise breaks for that harness | Spikes S1/S2 first; fixed paths; portable handoff fallback. |
| Harness CLI updates change session formats | Old sessions stop resuming | Pin versions per golden image; resume compatibility rule per adapter; keep old golden images. |
| Cold start too slow | Poor experience after a session sleeps | Warm window (`idleTtl`); project snapshots; measure in S4. |
| Vercel `durable-harness`, Sandbox or Workflow APIs change (beta / experimental parts) | Rework | Keep Vercel calls behind small modules (`sandbox.ts`, `workflow/`); read changelogs monthly. |
| Restores from snapshot are slow (vercel/sandbox#361 reported ~9 s) | Slower wake | Budget for it; warm window. |
| Keys leak through an agent | Account abuse | Brokered keys by default; token broker for Codex; materialized logins only with a warning; per-account spend alerts. |
| Provider terms change or are enforced more strictly | An account-login kind must be switched off | API key always available as fallback; terms table in [13](./13-provider-accounts.md) rechecked before shipping and on each change. |
| T3 Code upstream moves fast | Vendored code drifts | Small slices; `sync.ts status` monthly. |

## Open decisions to make before phase 1

See [decisions](./decisions.md). The ones that block phase 1 code:

1. Zod vs Effect Schema for `packages/contracts`.
2. Region (`iad1` proposed).
3. Blob store (Vercel Blob proposed).
4. KMS provider (AWS KMS proposed) vs WorkOS Vault.

Already settled: the web app uses TanStack Start (D14); provider accounts
where supported, API keys otherwise (D15); Upstash Redis (D17, D18) with
doorbells (D20); Better Auth (D19).
