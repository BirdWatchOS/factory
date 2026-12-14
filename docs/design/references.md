# References

All read on **2026-12-05** unless noted. Vercel products change quickly; recheck
before building against them.

## T3 Code

`github.com/pingdotgg/t3code`, commit `cba2f06bc7fcaf14eb6a43754a03415ba9652c5f`
(2026-12-04). The local clone is at `_references/t3code`. The MIT license covers the code.

| Topic                                                | Files                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture rules                                   | `AGENTS.md`, `docs/internals/00_glossary.md`, `01_architecture.md`, `03_providers.md`                                                                                                                                                                                                                                                                                                        |
| Domain model, item kinds, capabilities, stream items | `packages/contracts/src/orchestrationV2.ts`                                                                                                                                                                                                                                                                                                                                                  |
| Adapter interface and events                         | `packages/provider-core/src/server/ProviderAdapter.ts`                                                                                                                                                                                                                                                                                                                                       |
| Orchestrator, transaction, outbox, worker            | `apps/server/src/orchestration-v2/Orchestrator.ts`, `EventSink.ts`, `EffectOutbox.ts`, `EffectWorker.ts`                                                                                                                                                                                                                                                                                     |
| Recovery and continuation                            | `ProviderRuntimeRecoveryService.ts`, `RestartContinuation.ts` (same folder)                                                                                                                                                                                                                                                                                                                  |
| Live delivery limits                                 | `ThreadStream.ts`, `ThreadLiveEventCoalescer.ts`, `LiveStreamBudget.ts`, `WireProjection.ts`                                                                                                                                                                                                                                                                                                 |
| Checkpoints                                          | `apps/server/src/orchestration-v2/CheckpointService.ts`, `apps/server/src/checkpointing/CheckpointStore.ts`, `apps/server/src/vcs/GitVcsDriver.ts`                                                                                                                                                                                                                                           |
| Cross-machine handoff (git bundle)                   | `apps/server/src/peer/handoff/HandoffGit.ts`, `ThreadHandoff.ts`                                                                                                                                                                                                                                                                                                                             |
| Portable context                                     | `apps/server/src/orchestration-v2/ContextHandoffService.ts`, `packages/provider-core/src/server/handoffBudget.ts`                                                                                                                                                                                                                                                                            |
| Claude Code                                          | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`, `apps/server/src/provider/Drivers/ClaudeHome.ts`, `apps/server/src/claudeHistoryWorker.ts`                                                                                                                                                                                                                                   |
| Codex                                                | `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`, `apps/server/src/provider/codexLaunchArgs.ts`, `Drivers/CodexHomeLayout.ts`, `CodexManagedRuntime.ts`, `packages/effect-codex-app-server`                                                                                                                                                                                     |
| Pi                                                   | `packages/provider-pi/src/server/adapter.ts`, `mcpInjection.ts`, `usage.ts`                                                                                                                                                                                                                                                                                                                  |
| Antigravity                                          | `apps/server/src/orchestration-v2/Adapters/AntigravityAdapterV2.ts`, `apps/server/src/provider/antigravityAuthSupport.ts`, `provider/acp/AntigravityAcpSupport.ts`, `provider/acp/AntigravitySessionFiles.ts`                                                                                                                                                                                |
| Client connection rules                              | `docs/internals/09_connection-runtime.md`, `packages/client-runtime/src/connection/`                                                                                                                                                                                                                                                                                                         |
| Web UI rules and components                          | `docs/internals/10_web-ui.md`, `16_performance-regressions.md`, `apps/web/src/components/`                                                                                                                                                                                                                                                                                                   |
| Project config                                       | `docs/user/t3-json.md`                                                                                                                                                                                                                                                                                                                                                                       |
| Secrets, MCP tools                                   | `apps/server/src/secrets/`, `apps/server/src/mcp/`                                                                                                                                                                                                                                                                                                                                           |
| Vendored UI (read 2026-12-05)                        | `apps/web/src/components/ui/`, `hooks/useCommitOnBlur.ts`, `lib/{utils,windowControlsOverlay,observeResize,safePolygon,visibleAnimation}.ts`. The full list is in `vendor/t3code/lock.json`.                                                                                                                                                                                                 |
| TypeScript, lint, format and Tailwind                | `apps/web/tsconfig.json`, `tsconfig.base.json` (strict, `exactOptionalPropertyTypes`, Bundler resolution); root `vite.config.ts` `fmt` block (oxfmt 0.79.0 through vite-plus 1.8.0, defaults: width 100, double quotes, trailing commas) and `lint` block (oxlint 1.94.0; their own `oxlint-plugin-t3code` and `@shadcn/lint`); `apps/web/src/index.css` (theme tokens and custom utilities) |
| Patched dependencies                                 | `pnpm-workspace.yaml` `patchedDependencies`: `@pierre/diffs@1.7.0-beta.4`; `apps/web/package.json`: `@pierre/words` as a local tarball                                                                                                                                                                                                                                                       |

- T3 Code reserves its names, logos and look. The trademark policy asks published forks to
  use their own name and icons and clearly identify themselves as unofficial. See
  [TRADEMARK.md](https://github.com/pingdotgg/t3code/blob/cba2f06bc7fcaf14eb6a43754a03415ba9652c5f/TRADEMARK.md)
  (read 2026-12-10 at `cba2f06`).

### Keeping harness processes running (read 2026-12-13)

T3 Code sources for keeping a harness process running, cited in
[03, section 7](./03-t3code-study.md#7-keeping-a-coding-agent-running). Paths are relative to
`_references/t3code` at `cba2f06`.

| Topic                                    | Files                                                                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T3 Code's own docs                       | `docs/internals/00_glossary.md`, `01_architecture.md`, `07_server-updates.md`, `docs/user/background-service.md`                                               |
| Background service and launcher          | `apps/server/src/cloud/bootService.ts`, `apps/server/src/serviceLauncher.ts`, `apps/server/src/serverOwnership.ts`, `apps/server/src/serverRuntimeStartup.ts`  |
| Agent processes                          | `apps/server/src/process/agentScope.ts`, `apps/server/src/process/providerProcesses.ts`                                                                        |
| Claude Code through the Claude Agent SDK | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`                                                                                                 |
| Sessions, loss and recovery              | `apps/server/src/orchestration-v2/`: `ProviderSessionManager.ts`, `ProviderRuntimeRecoveryService.ts`, `RestartContinuation.ts`, `ProviderTurnStartService.ts` |
| Saved commands, events and effects       | `apps/server/src/orchestration-v2/`: `EventSink.ts`, `EffectOutbox.ts`, `EffectWorker.ts`, `Orchestrator.ts`; `apps/server/src/persistence/Sqlite.ts`          |
| Codex                                    | `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`                                                                                                  |

## Vercel

### Board (read 2026-12-07)

`github.com/vercel/board`, commit `a4236f4` (2026-12-06). Apache-2.0 license. The board plan
cites repo paths and lines at this commit.

| Topic                                                     | Files                                                                                                                                                                                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Design spec                                               | `SPEC.md`                                                                                                                                                                                                                                       |
| Package docs: concepts, sync, guides, reference           | `packages/board/docs/` (`01-board/`, `02-sync/`, `03-guides/`, `04-reference/`)                                                                                                                                                                 |
| Server: writes, reads, tasks, access, watchers, schedules | `packages/board/src/server/`                                                                                                                                                                                                                    |
| Message schemas, events and folds                         | `packages/board/src/contract/`                                                                                                                                                                                                                  |
| HTTP API, CLI and TypeScript client                       | `packages/board/src/api/routes.ts`, `packages/board/src/cli/`, `packages/board/src/client/client.ts`                                                                                                                                            |
| Backends and Postgres storage                             | `packages/board/src/backend-{vercel,http,local,postgres}/`, `packages/board/sql/postgres/schema.sql`                                                                                                                                            |
| Local scheduler                                           | `packages/board/src/scheduler/local.ts`                                                                                                                                                                                                         |
| GitHub and Slack sync                                     | `packages/board/src/sync/engine.ts`, `packages/board/src/sync/github.ts`, `packages/board/docs/02-sync/`                                                                                                                                        |
| Inspector (the viewer)                                    | `packages/board/inspector/`, `packages/board/src/inspect/`, `packages/board/docs/03-guides/02-inspector.md`                                                                                                                                     |
| Agent skill                                               | `skills/board/SKILL.md`, `skills/board/references/swarm.md`                                                                                                                                                                                     |
| Templates                                                 | `templates/factory/`, `templates/swarm/`, `templates/inspector/`                                                                                                                                                                                |
| Pending changes and changelog                             | `.changeset/reader-inbox.md`, `.changeset/vb-inbox.md`, `packages/board/CHANGELOG.md`                                                                                                                                                           |
| Our own sign-in: `authenticate`, grants, hosted routes    | `packages/board/docs/01-board/01-mounting.md` ("Callers of your own"), `packages/board/docs/01-board/09-access.md`, `packages/board/docs/03-guides/07-build-a-ui.md`, `packages/board/src/server/auth.ts`, `packages/board/src/server/serve.ts` |

- Introducing Vercel Board (2026-11-18), launch post with the scripted demo replay: https://vercel.com/blog/introducing-vercel-board
- Docs home (concepts, access, CLI reference, SDK and guides): https://vercel.com/docs/board
- Boards: https://vercel.com/docs/board/concepts/boards
- Actors: https://vercel.com/docs/board/concepts/actors
- Tasks: https://vercel.com/docs/board/concepts/tasks
- Access: https://vercel.com/docs/board/access
- CLI reference: https://vercel.com/docs/board/cli-reference
- SDK, running watchers: https://vercel.com/docs/board/sdk#run-watchers
- SDK reference (covers 0.57.0; does not document `authenticate`): https://vercel.com/docs/board/sdk
- npm `@vercel/board` 0.64.0 (release commit `48efc98`): https://www.npmjs.com/package/@vercel/board
- Agent swarm guide: https://vercel.com/docs/board/guides/agent-swarm
- Bring your own Postgres: https://vercel.com/docs/board/guides/bring-your-own-postgres
- Agent onboarding playbook: https://vercel.com/board-getting-started.md
- OrcDev, "Vercel Just Shipped A Headless Slack For AI Agents" (2026-12-01): https://www.youtube.com/watch?v=sVQcj-B774c
- Vercel's MCP server: schemas for its 20 `*_board_*` tools.

Used by the [board plan](../plans/board/README.md) (D64).

## Web app: TanStack Start (read 2026-12-05)

- TanStack Start 1.0 announcement: https://tanstack.com/blog/tanstack-start-1-0
- Hosting: https://tanstack.com/start/latest/docs/framework/react/guide/hosting
- Nitro Vite plugin on Vercel: https://vercel.com/kb/guide/nitro-vite-plugin
- Better Auth with TanStack Start: https://www.better-auth.com/docs/integrations/tanstack
- Better Auth cookies: https://www.better-auth.com/docs/concepts/cookies

## First version: Convex, Better Auth and hosting (read 2026-12-07)

Sources for the board's backend (Decided, D66–D69) and hosting (Proposed, P85).
Convex and Vercel change quickly. Recheck limits before relying on them.

- Convex + Better Auth, TanStack Start guide:
  https://labs.convex.dev/better-auth/framework-guides/tanstack-start. It
  installs `convex` (1.25.0 or later), `@convex-dev/better-auth` and
  `better-auth` (`~1.7.25`). It writes `convex/convex.config.ts`,
  `auth.config.ts`, `auth.ts` and `http.ts`, and `src/lib/auth-server.ts`,
  `src/lib/auth-client.ts` and `src/routes/api/auth/$.ts` in the app. It uses
  `convexBetterAuthReactStart` (`handler`, `getToken`),
  `ConvexBetterAuthProvider` and `expectAuth`. `SITE_URL` and
  `BETTER_AUTH_SECRET` are set on the Convex deployment; `VITE_CONVEX_URL`
  and `VITE_CONVEX_SITE_URL` (ending in `.site`) go to the app. We pin
  `@convex-dev/better-auth` 0.13.1 and `better-auth` 1.7.30 (D68, P89).
- Convex HTTP actions: https://docs.convex.dev/functions/http-actions. They are
  served on the deployment's `.convex.site` domain and routed with
  `httpRouter` in `convex/http.ts`. Limits on the page: `multipart/form-data`
  bodies up to 20 MiB, responses up to 100 MiB, 64 MiB of memory. Streaming
  response bodies work. The page states no execution timeout (P87).
- Convex scheduled functions:
  https://docs.convex.dev/scheduling/scheduled-functions. `runAfter` and
  `runAt`. Scheduling from a mutation is atomic with that mutation. A
  scheduled mutation runs exactly once; an action runs at most once. One
  function can schedule up to 1,000 functions, with 8 MB of arguments in
  total. Lease expiry (`packages/backend/convex/timers.ts`) relies on this,
  and so does the daily idempotency-key cleanup, which schedules itself again
  until no old keys are left.
- Convex OCC and atomicity: https://docs.convex.dev/database/advanced/occ.
  Optimistic concurrency: a transaction takes no locks up front, and on a
  conflict Convex runs it again ("several retries if necessary"). The page
  gives no retry limit ([board 10](../plans/board/10-storage.md)).
- Convex cron jobs: https://docs.convex.dev/scheduling/cron-jobs. Cron jobs
  are defined in `convex/crons.ts`; `crons.daily` takes named arguments
  such as `hourUTC` and `minuteUTC`. Ours deletes old idempotency keys
  every day at 04:00 UTC ([board 10](../plans/board/10-storage.md#idempotency)).
- Convex backups: https://docs.convex.dev/database/backup-restore. Manual
  backups ("Backup Now") are kept 7 days. Scheduled backups need a Convex Pro
  plan: daily ones are kept 7 days, weekly ones 14 days. Backups can include
  file storage. A restore wipes the deployment's data and replaces it with
  the backup's. `npx convex export` writes a ZIP that the CLI can import into
  the same or another deployment ([board 10](../plans/board/10-storage.md#retention-and-backups), O41).
- Convex schemas: https://docs.convex.dev/database/schemas. The first push
  after a schema change checks every existing document, and the push fails if
  any document does not match (unless `schemaValidation` is `false`)
  ([board 10](../plans/board/10-storage.md)).
- Convex indexes: https://docs.convex.dev/database/reading-data/indexes/. The
  page describes no unique index or unique constraint; `.unique()` is a
  query method ([board 10](../plans/board/10-storage.md#tables)).
- Convex realtime: https://docs.convex.dev/realtime. Convex tracks what a
  query read and updates its subscriptions when that data changes; every
  subscription moves to the same database snapshot. The page does not mention
  WebSockets ([board 06](../plans/board/06-realtime.md)).
- Convex React: https://docs.convex.dev/client/react. `ConvexReactClient`
  holds a WebSocket to the deployment and reconnects on its own. `useQuery`
  results update when the data changes, and all of them reflect one state of
  the database ([board 06](../plans/board/06-realtime.md#the-viewer-reactive-queries)).
- Convex actions: https://docs.convex.dev/functions/actions. Each
  `runQuery` or `runMutation` call from an action is its own transaction,
  not consistent with the others. The page says actions time out after
  10 minutes and have 64 MB of memory in the Convex runtime
  ([board 06](../plans/board/06-realtime.md#agents-long-polls-inside-an-http-action)).
- Convex best practices: https://docs.convex.dev/understanding/best-practices/.
  A query is not run again when `Date.now()` changes. Each
  `ctx.runQuery` or `ctx.runMutation` in an action runs in its own
  transaction ([board 06](../plans/board/06-realtime.md#the-viewer-reactive-queries)).
- Convex limits: https://docs.convex.dev/production/state/limits.
  Concurrency is set by deployment class: Free and Starter (S16) allow 64
  Convex-runtime and HTTP actions at once, Professional (S256) 512. It gives
  30 minutes for Convex-runtime actions and 10 minutes for Node actions, and
  does not say which applies to HTTP actions. The Actions page says
  10 minutes; the two pages disagree
  ([board 06](../plans/board/06-realtime.md#agents-long-polls-inside-an-http-action)).
- TanStack Start on Vercel:
  https://vercel.com/docs/frameworks/full-stack/tanstack-start. It deploys
  through the Nitro Vite plugin (`nitro/vite`, with
  `plugins: [tanstackStart(), nitro(), viteReact()]`). The app runs as Vercel
  Functions on Fluid Compute (P85, P89).

## Coding agent plugins and MCP (read 2026-12-07)

Sources for the board's MCP server and the Factory plugin (Decided, D77), including
their configuration and behavior (Proposed, P93).
Coding agent harnesses change fast. Recheck these sources before relying on them.

| Source                                       | Topic                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code docs: plugins                    | <https://code.claude.com/docs/en/plugins>, `/plugins/create-marketplace`, `/plugins/manifest-reference`, `/plugins/install`, `/plugins/cli-reference`: `.claude-plugin/marketplace.json` with a relative `source`, `userConfig` with `sensitive`, `${user_config.KEY}` in an HTTP server's `headers`, version pinning, auto-update off for other marketplaces. |
| Claude Code docs: MCP                        | <https://code.claude.com/docs/en/mcp>: `claude mcp add --transport http`, scopes, and tool names `mcp__plugin_<plugin>_<server>__<tool>`.                                                                                                                                                                                                                      |
| Codex docs                                   | <https://developers.openai.com/codex/plugins/build>, `/codex/mcp`, `/codex/skills`, `/codex/config-reference`: `.agents/plugins/marketplace.json`, `codex plugin` commands, `bearer_token_env_var`, `http_headers`, `tool_timeout_sec`, skill namespaces.                                                                                                      |
| Codex source, `openai/codex` `rust-v0.173.0` | `agent_plugin_config.rs` (the portable `mcp.json` drops `Authorization`), `plugin_config.rs` (the `.codex-plugin` MCP file takes `config.toml` keys), `manager.rs` (Git marketplaces refresh when a session starts).                                                                                                                                           |
| MCP TypeScript SDK v2                        | <https://ts.sdk.modelcontextprotocol.io/v2/serving/http> and `/v2/servers/tools`; npm `@modelcontextprotocol/server` and `/client` 2.4.0: `createMcpHandler`, stateless per-request servers, `responseMode: "json"`, 2025 clients served by default.                                                                                                           |
| Command-line tools                           | `claude` 2.1.337 (`plugin validate`, `marketplace add`, `install`, `configure --values-stdin`) and `codex-cli` 0.173.0 (`plugin marketplace add`, `plugin add`, `mcp get`).                                                                                                                                                                                    |

## Web UI libraries and owned copies (read 2026-12-06)

See [the edit records](../../packages/ui/src/components/NOTES.md) for registry sources, hashes
and edits. The [license notices](../../packages/ui/src/components/LICENSES.md) include the MIT
texts for the owned copies (Decided, D58).

- Streamdown `streamdown` 2.8.1 and `@streamdown/code` 2.0.1 (Apache-2.0),
  read 2026-12-06: https://github.com/vercel/streamdown.
- Shiki `shiki` 4.6.0 (MIT), read 2026-12-06:
  https://www.npmjs.com/package/shiki. The app gets Shiki through `@streamdown/code`.
- `@pierre/diffs` 1.7.2 and `@pierre/trees` 1.1.1 (Apache-2.0), read 2026-12-06:
  https://www.npmjs.com/package/@pierre/diffs and
  https://www.npmjs.com/package/@pierre/trees. **Proposed (P31).** The diff viewer needs
  T3 Code's runtime fixes for `@pierre/diffs`. **Decided (D58).** Add `@pierre/trees`
  for the file tree when building the diff viewer.
- `rehype-harden` 1.1.9 (MIT), read 2026-12-06: Streamdown's URL hardening
  step, which we configure ourselves because its defaults allow every URL.
  https://github.com/vercel-labs/markdown-sanitizers.
- `unified` 11.0.5 (MIT), read 2026-12-06: types for `markdown.tsx`'s plugins.
  https://github.com/unifiedjs/unified.
- `anser` 2.3.6 (MIT), read 2026-12-06: https://www.npmjs.com/package/anser.
  **Decided (D58).** Add it to parse ANSI codes when building command output.
- `@shadcn/react` 0.3.1 (MIT), read 2026-12-06:
  https://www.npmjs.com/package/@shadcn/react.
- shadcn/ui registry, style `base-mira` (MIT, Copyright (c) 2023 shadcn),
  read 2026-12-06: https://ui.shadcn.com/r/styles/base-mira/message-scroller.json.
- npm `shadcn` 4.24.1 `dist/tailwind.css` (MIT), read 2026-12-06:
  https://www.npmjs.com/package/shadcn. The `scroll-fade-t` and `scroll-fade-b`
  utilities are in `packages/ui/src/styles/agent.css`.
- coss ui registry toast (MIT, Copyright (c) 2025 coss.com and Origin UI),
  read 2026-12-06: https://coss.com/ui/r/toast.json.

## Coding agent harnesses (read 2026-12-05)

- Claude Agent SDK overview: https://code.claude.com/docs/en/agent-sdk/overview
- Claude Agent SDK hosting (subprocess model): https://code.claude.com/docs/en/agent-sdk/hosting
- Codex app-server: https://learn.chatgpt.com/docs/app-server

## oxlint and oxfmt (read 2026-12-06)

**Decided (D54).** Factory uses the linter and formatter versions T3 Code pins.

- T3 Code's setup: root `vite.config.ts` `lint` and `fmt` blocks, `pnpm-workspace.yaml` catalog
  (`vite-plus: 1.8.0`), root `package.json` (`vp lint --report-unused-disable-directives`,
  `vp fmt`), `apps/web/vite.config.ts` (`react({ compiler: true })`), at `cba2f06`.
- vite-plus 1.8.0 pins `oxlint` `=1.94.0` and `oxfmt` `=0.79.0` (npm registry,
  `npm view vite-plus@1.8.0 dependencies`): https://registry.npmjs.org/vite-plus
- npm registries: https://registry.npmjs.org/oxlint and https://registry.npmjs.org/oxfmt.
- Installed package sources: both tools' `--help`
  (`--stdin-filepath`, `--check`, `--list-different`, `--ignore-pattern`,
  `--report-unused-disable-directives-severity`) and their `configuration_schema.json`
  (`options.reportUnusedDisableDirectives` is allowed only in the root config; overrides take
  `files`, `excludeFiles`, `plugins`, `jsPlugins`, `rules`, `env`, `globals`).
- Formatter behavior (checked 2026-12-06). oxfmt from stdin returns the input unchanged,
  with exit code 0 and no warning, when the config ignores the path. It exits 2 on a syntax
  error.

## Harness sandboxes (read 2026-12-14)

Sources for [16 · Running a harness in a sandbox](./16-harness-sandbox.md) (D119–D123,
P119–P125, O67, O68).

**Vercel Workflow** (`workflow` 5.10.1):

- Workflow SDK with TanStack Start: https://workflow-sdk.dev/docs/getting-started/tanstack-start
- Vercel World (system environment variables, per-run limits): https://workflow-sdk.dev/worlds/vercel
- Pricing and run limits (events per run, replay): https://vercel.com/docs/workflows/pricing
- The QuickJS engine and memory snapshots (`WORKFLOW_VM`, `WORKFLOW_SNAPSHOT_THRESHOLD`, the
  default event limit): `@workflow/core` 5.10.1, `dist/runtime/vm-mode.d.ts`,
  `dist/runtime/start.d.ts` and `dist/runtime/event-limit-warning.js`

**Vercel Sandbox** (`@vercel/sandbox` 5.3.1, published 2026-12-11):

- The package README (persistence, timeouts, limits, the default image):
  https://www.npmjs.com/package/@vercel/sandbox/v/5.3.1
- Pricing and run limits: https://vercel.com/docs/sandbox/pricing
- Persistent sandboxes: https://vercel.com/docs/sandbox/concepts/persistent-sandboxes
- Snapshots: https://vercel.com/docs/sandbox/concepts/snapshots
- Migrating ("Files persist, processes don't"): https://vercel.com/docs/sandbox/migrate
- JavaScript SDK: https://vercel.com/docs/sandbox/sdk/javascript
- Long-running, detached commands: https://vercel.com/docs/sandbox/examples/execute-long-running-tasks
- Extend a session: https://vercel.com/docs/rest-api/sandboxes/extend-session-timeout
- Snapshot speed: https://vercel.com/changelog/vercel-sandbox-snapshot-creation-is-now-up-to-10x-faster
- Firewall and credentials brokering: https://vercel.com/docs/sandbox/concepts/firewall
- Separate users: https://vercel.com/docs/sandbox/concepts/multi-agent
- Images, with Claude Code in the default image: https://vercel.com/docs/sandbox/concepts/images
- Kept saved disks (`keepLastSnapshots`: 1 to 10 kept, `expiration: 0` for no expiry, older ones
  deleted at once by default): `dist/sandbox.d.ts` in the package

**Upstash Redis:**

- XADD and trimming: https://upstash.com/docs/redis/commands/streams/xadd
- REST API (commands and pipelines over HTTP, no blocking reads): https://upstash.com/docs/redis/features/restapi
- EVAL: https://upstash.com/docs/redis/sdks/ts/commands/scripts/eval
- ACL users: https://upstash.com/docs/redis/commands/server/acl-setuser
- Limits and prices: https://upstash.com/docs/redis/overall/billing

**Claude Agent SDK** (0.3.346):

- Hosting patterns: https://code.claude.com/docs/en/agent-sdk/hosting
- Sessions and choosing the session ID: https://code.claude.com/docs/en/agent-sdk/sessions
- `sdk.d.ts`: `spawnClaudeCodeProcess` (line 2765), the Claude Code version check
  (lines 2178–2183), `sessionId` (lines 2339–2343)

## Google Cloud access (read 2026-12-10)

Sources for [Access to Google Cloud](../gcp-access.md) (D94, P118).

- API keys: https://docs.cloud.google.com/docs/authentication/api-keys. A standard key "doesn't
  identify a principal", so IAM cannot authorize resource changes with it.
- Compute Engine roles: https://docs.cloud.google.com/compute/docs/access/iam.
  `roles/compute.admin` is full control of every Compute Engine resource; a VM that runs as a
  service account also needs `roles/iam.serviceAccountUser` on that account.
- Service account keys: https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys.
  Keep keys out of repos and temporary folders, rotate them, disable unused or leaked keys.

### Compute Engine operations (read 2026-12-07)

- VM lifecycle: https://docs.cloud.google.com/compute/docs/instances/instance-lifecycle
- Starting and stopping VMs: https://docs.cloud.google.com/compute/docs/instances/stop-start-instance
- Billing by VM state: https://docs.cloud.google.com/compute/docs/instances/suspend-stop-reset-instances-overview
- Suspending and resuming VMs: https://docs.cloud.google.com/compute/docs/instances/suspend-resume-instance
- Graceful shutdown: https://docs.cloud.google.com/compute/docs/instances/graceful-shutdown-overview
- Persistent disks: https://docs.cloud.google.com/compute/docs/disks/persistent-disks
- Disk and image pricing: https://cloud.google.com/compute/disks-image-pricing
