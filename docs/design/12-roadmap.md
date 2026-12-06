# 12 · Roadmap

**Proposed (P17).** The phase order is a recommendation. Pi is the default
harness for sandbox-hosted sessions (Decided, D40). Requirements marked
Decided below follow the [decision ledger](./decisions.md). Prove the hard,
unknown parts first: native resume after restore, sandbox startup and detached
processes. Then build the product around them.

## Phase 0 · Risk tests (prove the risky parts)

**Today (Decided, D60, exception to D8):** code preparation is done;
`packages/runner` has dependencies and protocol types but no runtime code.
The [web guide](../webapp/README.md) and the
[server guide](../server/README.md) list what is prepared and what is left.
Risk tests are still the first behavior code. The TanStack Start migration
(D14, D60) needs a separate ask; `apps/webapp` remains the Next.js scaffold.

Each [risk test](./02-glossary.md#planning) is throwaway code in `risk-tests/`. Each
ends with a short write-up in `docs/risk-tests/` and an update to the doc it
affects.

| #                   | Risk test                                        | Question                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Done when                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="r1"></a>R1   | **Resume round trip: Claude Code**               | Which files must we capture so `resume` works in a brand-new sandbox?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Turn 3 in sandbox B remembers turns 1–2 from sandbox A, using only the bundle. The harness opens once during restore; turns 3 and 4 use that same process, with a capture between them ([harness lifetime](./05-harness-adapters.md#the-runner), Decided, D24). Allow-list written down.                                   |
| <a id="r2"></a>R2   | **Resume round trip: Codex**                     | Same, with `thread/resume`. Does the state SQLite matter?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Same as R1.                                                                                                                                                                                                                                                                                                                |
| <a id="r3"></a>R3   | **Detached runner survives**                     | Does a `runCommand({ detached: true })` process keep running across workflow steps and Function exits? Does `command.logs()` replay from the start?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | A runner keeps a harness alive for 30 minutes while three separate steps check on it.                                                                                                                                                                                                                                      |
| <a id="r4"></a>R4   | **Sandbox startup budget**                       | Harness snapshot → runner ready → clone a real repo → install → first token.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Timings for one small and one large Birdwatch repo. Decides whether phase 2 project snapshots are needed.                                                                                                                                                                                                                  |
| <a id="r5"></a>R5   | **Injected keys**                                | Do `claude`, `codex` and `pi` start with a placeholder key and work when the firewall adds the real header?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A turn succeeds; `env` inside the sandbox shows only the placeholder.                                                                                                                                                                                                                                                      |
| <a id="r6"></a>R6   | **Workflow wake pattern**                        | `start(sessionActivation, [id], { hook: { token: "ses:<id>:activation" } })` idempotent admission (Proposed, P52): `HookConflictError` resumes the owner; `HookNotFoundError` starts again. Test hook/wait races; two concurrent starts; message during stop; an activation that stops with no sandbox; lease expiry while the old sandbox is alive ([lease lifecycle](./06-orchestration.md#steps-and-waits), Decided, D23). Interrupt during `starting`, before and after prompt send; runner loss before and after the `consumed` ack ([runner rules](./05-harness-adapters.md#the-runner), Decided, D33).                                                                                                                                                             | No lost or duplicated turns in a scripted race test; no prompt ever runs twice. Retry follows the [lost-turn rules](./06-orchestration.md#lost-turns) (Decided, D22).                                                                                                                                                      |
| <a id="r7"></a>R7   | **Account login**                                | Codex: does our server-side ChatGPT OAuth plus `auth.command` broker work in a sandbox? Do API keys and broker logins keep the same Codex model-provider id when [switching credentials](./13-provider-credentials.md#choosing-a-credential-for-a-session) (Decided, D29)? Pi and Antigravity: does the CLI log in inside a login sandbox, and can we lift out the auth file and reuse it in a second sandbox?                                                                                                                                                                                                                                                                                                                                                            | One turn per harness runs on a stored account login in a fresh sandbox. (Claude Code is excluded: API key only, see [13](./13-provider-credentials.md).)                                                                                                                                                                   |
| <a id="r8"></a>R8   | **TanStack Start as static SPA (Proposed, P27)** | Does SPA mode deploy to Vercel as plain static files with a shell rewrite and no Function, and do auth cookies work against `apps/server`?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Shell served, deep links work, a signed-in request reaches the API; no server functions or server routes deployed; shell prerender reads no sign-in session. If static hosting fails, check Start's documented Nitro deploy with a Function serving only the shell. See [09](./09-webapp.md#risk-test-r8-before-building). |
| <a id="r9"></a>R9   | **Latency and transport**                        | With SSE, the harness input long-poll and the Redis change signal (and polling every ~300 ms without it, for comparison): how long from `POST /api/sessions/:id/messages` to the harness, from `POST /api/sessions/:id/interrupt` to the harness, and from a harness token to the screen, on a ready sandbox? Also: several tabs plus commands over HTTP/1.1 (dev) and HTTP/2 (prod); frames and pings flushed at once through Vercel's proxy and compression; session-row lock contention under fast batches; Upstash: subscriber connections across instance suspension and recycling, against the plan limit; change signals per second and how they are billed; SSE reads per second with 100 viewers on one busy session (read window and shared read per instance). | Measured numbers. They decide whether we ever need a WebSocket (O14). See [15](./15-realtime-transport.md#latency-we-expect-estimates-not-measured).                                                                                                                                                                       |
| <a id="r10"></a>R10 | **Resume round trip: Pi**                        | Which files must we capture so `--session <path>` resumes in a brand-new sandbox? Pi's harness session id is the session file path, so the absolute path must be identical after restore.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Same as R1.                                                                                                                                                                                                                                                                                                                |

**Proposed (P17):** R10 blocks phase 1.

## Phase 1 · One person, one harness, end to end

Goal: a member opens the web app, starts a Pi session on a
Birdwatch repo, closes the tab, reopens it on another device, and sees the
agent's work continue. Next day, the session wakes and resumes natively.

- `packages/contracts`, `packages/db` (Drizzle + Neon), `packages/runner`,
  `packages/client-core`.
- GitHub sign-in through Better Auth (Proposed, P20; Better Auth is Decided,
  D19). One organization, created by us (Decided, D26); use Better Auth's
  organization plugin with `allowUserToCreateOrganization: false` and teams
  off (Proposed). Phase 1 sharing offers `owner` / `viewer` under the
  [access rules](./10-security.md#user-sign-in-and-access) (Decided, D27;
  Proposed phase).
- Provider credentials: account sign-in where the provider supports it, API
  keys otherwise (Decided, D15); several per member (Decided, D13). Envelope
  encryption in Postgres is Proposed (P13); the key store is Open (O6).
  An `invalid` credential has an `invalid_reason`; ask for a new sign-in or
  API key. ([13](./13-provider-credentials.md))
- Credential switches take effect in the next activation under the
  [switching rules](./13-provider-credentials.md#choosing-a-credential-for-a-session)
  (Decided, D29).
- Harness snapshot build workflow, one region. Pin the Vercel base image by
  digest and put our pinned harnesses first on `PATH` (Proposed, P53); the
  smoke test checks which binary runs. Harness pins already live in
  `infra/harness-snapshot/versions.json` (D60).
- `sessionActivation` holds the session lease under the
  [activation lifecycle](./06-orchestration.md#steps-and-waits) (Decided, D23).
- Runner: Pi adapter (RPC mode), importing official RPC types from
  `@earendil-works/pi-coding-agent` as types only, with our own JSON-lines
  client and approval gate (Decided, D56). Events out, harness input in, bundle capture at turn
  end for every turn that ran, restore, under the
  [harness lifetime rules](./05-harness-adapters.md#the-runner) (Decided, D24).
- API: session state, SSE events, send, interrupt, retry, answer requests.
  Retry follows the [lost-turn rules](./06-orchestration.md#lost-turns)
  (Decided, D22); commands use [receipts](./08-api-and-streaming.md#commands)
  (Proposed, P28).
- Upstash Redis change signals for SSE streams and the harness input long-poll
  (Decided, D20).
- Web app: sidebar, timeline, composer, approvals, per-turn diff, under the
  [API boundary](./09-webapp.md#decided) (Decided, D21).
- Prepared UI: the initial copies (D51), helper file sets and owned agent
  components (D58, D60) are ready. Wire shadcn theme variable names (Proposed,
  P49); `shimmer` and `scroll-fade` are already in
  `packages/ui/src/styles/agent.css`.
- Markdown: wire Streamdown with `@streamdown/code` (Decided, D58). Proposed:
  restrict image origins to our API and Blob, disable data images, preserve
  sanitization and link safety, and add an image-URL leak fixture
  ([hardening](./09-webapp.md#stack)).
- Diff viewer: our Pierre worker provider and theme hook, plus a pnpm patch
  carrying T3's runtime fixes before the viewer ships (Proposed, P31).
  `@pierre/diffs` 1.7.2 is installed unpatched today; use `@pierre/trees` for
  the file tree (Decided, D58).
- Web spike: measure Legend List against Message Scroller with about 2,000
  tool rows, a streaming tail and paged history. The choice stays Open;
  exactly one library owns scrolling ([09](./09-webapp.md#timeline-items)).

**Not in phase 1:** Claude Code/Codex/Antigravity, project snapshots, PR creation,
MCP tools, mobile/desktop.

## Phase 2 · More harnesses and real work

- Claude Code adapter using the pinned official Agent SDK as a dependency,
  never copied or patched; Codex adapter using generated official app-server
  types and our own JSON-RPC client (Decided, D56). Run
  `pnpm codex-types --check` on every Codex bump.
- Session role `editor` under the [access rules](./10-security.md#user-sign-in-and-access)
  (Decided role and access, D27; Proposed phase).
- PR flow: push `hatchery/*` branch, open PR, read CI status.
- `hatchery.json` in repos: setup script, idle timeout, default harness
  (overrides Pi, D40).
- Project snapshots if R4 says sandbox startup is too slow.
- Lifecycle webhooks wired to the workflow.
- Retention and cleanup workflows.

## Phase 3 · Factory features

- Antigravity adapter using the official `@agentclientprotocol/sdk` with
  `agy acp` (Decided, D56).
- Hatchery harness, function-hosted (Decided, D39); open parts in O15.
- Token broker for Codex account logins.
- Injected MCP server for agents: PR tools, CI logs, `request_secret`,
  read another session.
- Scheduled and triggered sessions (issue labeled → session starts), on
  Vercel Workflow.
- Delegated sub-sessions (one session starts others).
- Desktop shell; then mobile.

## Risks

| Risk                                                                                  | Impact                                                       | Mitigation                                                                                                                            |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| A harness cannot resume from restored files (paths, versions, SQLite)                 | Core promise breaks for that harness                         | Risk tests R1/R2/R10 first; fixed paths; context handoff fallback.                                                                    |
| Third-party harness updates change harness session-file formats                       | Old sessions stop resuming                                   | Pin versions per harness snapshot; resume compatibility rule per harness adapter; keep old harness snapshots.                         |
| Sandbox startup too slow                                                              | Poor experience when a stopped session gets its next message | Idle timeout (`idleTtl`); project snapshots; measure in R4.                                                                           |
| Vercel `durable-harness`, Sandbox or Workflow APIs change (beta / experimental parts) | Rework                                                       | Keep Vercel calls behind small modules (`sandbox.ts`, `workflow/`); read changelogs monthly.                                          |
| Restores from snapshot are slow (vercel/sandbox#361 reported ~9 s)                    | Slower wake                                                  | Budget for it; idle timeout.                                                                                                          |
| Keys leak through an agent                                                            | Account abuse                                                | Injected keys by default; token broker for Codex; copied login files only with a warning; per-credential spend alerts.                |
| Provider terms change or are enforced more strictly                                   | An account-login kind must be switched off                   | API key always available as fallback; terms table in [13](./13-provider-credentials.md) rechecked before shipping and on each change. |
| T3 Code upstream moves fast                                                           | Vendored code drifts                                         | Small file sets; `sync.ts status` monthly.                                                                                            |

## Open decisions to make before phase 1

See [decisions](./decisions.md). The ones that block phase 1 code:

1. Contract library for the planned `packages/contracts` (Open, O2; leaning
   Zod). No Effect anywhere in Hatchery (Decided, D56).
2. Region (`iad1` is Proposed, P21).
3. Blob store (Open, O9; leaning Vercel Blob).
4. Key store: AWS KMS, WorkOS Vault or GCP KMS (Open, O6; leaning AWS KMS).

Already decided: the web app uses TanStack Start (D14); account logins
where supported, API keys otherwise (D15); Upstash Redis (D17, D18) with
change signals (D20); Better Auth (D19); the web app follows the
[API boundary](./09-webapp.md#decided) (D21).
