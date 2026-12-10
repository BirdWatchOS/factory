# References

All read on **2026-12-05** unless noted. Vercel products change quickly; recheck
before building against them.

## T3 Code

`github.com/pingdotgg/t3code`, commit `cba2f06bc7fcaf14eb6a43754a03415ba9652c5f`
(2026-12-04), local clone at `_references/t3code`. MIT license (code only);
`TRADEMARK.md` reserves the T3 names, logos and look.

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
| What we vendored (read 2026-12-05)                   | `apps/web/src/components/ui/`, `components/diffs/`, `components/AnimatedHeight.tsx`, `hooks/useCommitOnBlur.ts`, `lib/{utils,windowControlsOverlay,color,observeResize,safePolygon,visibleAnimation}.ts`; the full list is in `vendor/t3code/lock.json`                                                                                                                                      |
| Their TypeScript, formatter and Tailwind setup       | `apps/web/tsconfig.json`, `tsconfig.base.json` (strict, `exactOptionalPropertyTypes`, Bundler resolution); root `vite.config.ts` `fmt` block (oxfmt 0.79.0 through vite-plus 1.8.0, defaults: width 100, double quotes, trailing commas) and `lint` block (oxlint 1.94.0; their own `oxlint-plugin-t3code` and `@shadcn/lint`); `apps/web/src/index.css` (theme tokens and custom utilities) |
| Patched dependencies                                 | `pnpm-workspace.yaml` `patchedDependencies`: `@pierre/diffs@1.7.0-beta.4`; `apps/web/package.json`: `@pierre/words` as a local tarball                                                                                                                                                                                                                                                       |

- T3 Code's [TRADEMARK.md](https://github.com/pingdotgg/t3code/blob/cba2f06bc7fcaf14eb6a43754a03415ba9652c5f/TRADEMARK.md),
  read 2026-12-10 at `cba2f06` (`_references/t3code/TRADEMARK.md`): published forks
  should use their own name and icons and say unmistakably that they are unofficial.
  Used by D97 and O53.

How these were read: four read-only Codex (`gpt-6.1-sol`) sweeps over the
checkout, with their key claims spot-checked against the source (checkpoint
ref prefix, 50 MiB handoff limit, 128-event replay cap, Codex `app-server`
args, Antigravity `acp` args, Claude Agent SDK version, Codex token-sharing
provider).

## Vercel

### Sandbox

- Snapshots: https://vercel.com/docs/sandbox/concepts/snapshots
- Firewall and credentials brokering: https://vercel.com/docs/sandbox/concepts/firewall

### Workflow

- Docs home: https://workflow-sdk.dev/docs (useworkflow.dev redirects here), https://vercel.com/docs/workflow
- Workflows and steps: https://workflow-sdk.dev/docs/foundations/workflows-and-steps
- Errors and retries: https://workflow-sdk.dev/docs/foundations/errors-and-retries
- Idempotency: https://workflow-sdk.dev/docs/foundations/idempotency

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
- Docs home (17 pages: concepts, access, CLI reference, SDK, guides): https://vercel.com/docs/board
- Boards: https://vercel.com/docs/board/concepts/boards
- Actors: https://vercel.com/docs/board/concepts/actors
- Tasks: https://vercel.com/docs/board/concepts/tasks
- Access: https://vercel.com/docs/board/access
- CLI reference: https://vercel.com/docs/board/cli-reference
- SDK, running watchers: https://vercel.com/docs/board/sdk#run-watchers
- SDK reference (covers 0.57.0; does not document `authenticate`): https://vercel.com/docs/board/sdk
- npm `@vercel/board` (latest 0.64.0, published 2026-12-04, release commit `48efc98`; has `authenticate`, not the per-user inbox): https://www.npmjs.com/package/@vercel/board
- Agent swarm guide: https://vercel.com/docs/board/guides/agent-swarm
- Bring your own Postgres: https://vercel.com/docs/board/guides/bring-your-own-postgres
- Agent onboarding playbook: https://vercel.com/board-getting-started.md
- OrcDev, "Vercel Just Shipped A Headless Slack For AI Agents" (2026-12-01): https://www.youtube.com/watch?v=sVQcj-B774c
- Vercel's MCP server: the 20 `*_board_*` tools, read from their schemas in a Claude Code session.
- GitHub, handling failed webhook deliveries: https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries

Used by the [board plan](../plans/board/README.md) (D64).

## Web app: TanStack Start (read 2026-12-05)

- TanStack Start 1.0 announcement (2026-10-13): https://tanstack.com/blog/tanstack-start-1-0
- Migrating from the release candidate: https://tanstack.com/start/latest/docs/framework/react/migrate-from-release-candidate
- SPA mode (re-read 2026-12-05: static-shell rewrites, root loaders run at prerender): https://tanstack.com/start/latest/docs/framework/react/guide/spa-mode
- Selective SSR: https://tanstack.com/start/latest/docs/framework/react/guide/selective-ssr
- Static prerendering: https://tanstack.com/start/latest/docs/framework/react/guide/static-prerendering
- Hosting: https://tanstack.com/start/latest/docs/framework/react/guide/hosting
- TanStack Start on Vercel (re-read 2026-12-07, see below): https://vercel.com/docs/frameworks/full-stack/tanstack-start
- Nitro Vite plugin on Vercel: https://vercel.com/kb/guide/nitro-vite-plugin
- Better Auth with TanStack Start: https://www.better-auth.com/docs/integrations/tanstack
- Better Auth cookies (cross-subdomain): https://www.better-auth.com/docs/concepts/cookies
- npm dist-tags checked: `@tanstack/react-start` 1.170.0, `@tanstack/react-router` 1.170.46, `nitro` 3.0 RC.

## First version: Convex, Better Auth and hosting (read 2026-12-07)

The first version (D66–D69) was built on these pages. Each was re-read on
2026-12-07. Convex and Vercel change quickly: recheck a limit before relying on
it.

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
  ([board 10](../plans/board/10-storage.md#migrations)).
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
- TanStack Start on Vercel (page last updated 2026-11-14):
  https://vercel.com/docs/frameworks/full-stack/tanstack-start. It deploys
  through the Nitro Vite plugin (`nitro/vite`, with
  `plugins: [tanstackStart(), nitro(), viteReact()]`). The app runs as Vercel
  Functions on Fluid Compute (P85, P89).

## Coding agent plugins and MCP (read 2026-12-07)

What the board's MCP server and the Factory plugin are built on (D77, P93). Coding agent harnesses
change fast: recheck before relying on these.

| Source                                       | What we took                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code docs: plugins                    | <https://code.claude.com/docs/en/plugins>, `/plugins/create-marketplace`, `/plugins/manifest-reference`, `/plugins/install`, `/plugins/cli-reference`: `.claude-plugin/marketplace.json` with a relative `source`, `userConfig` with `sensitive`, `${user_config.KEY}` in an HTTP server's `headers`, version pinning, auto-update off for other marketplaces. |
| Claude Code docs: MCP                        | <https://code.claude.com/docs/en/mcp>: `claude mcp add --transport http`, scopes, and tool names `mcp__plugin_<plugin>_<server>__<tool>`.                                                                                                                                                                                                                      |
| Codex docs                                   | <https://developers.openai.com/codex/plugins/build>, `/codex/mcp`, `/codex/skills`, `/codex/config-reference`: `.agents/plugins/marketplace.json`, `codex plugin` commands, `bearer_token_env_var`, `http_headers`, `tool_timeout_sec`, skill namespaces.                                                                                                      |
| Codex source, `openai/codex` `rust-v0.173.0` | `agent_plugin_config.rs` (the portable `mcp.json` drops `Authorization`), `plugin_config.rs` (the `.codex-plugin` MCP file takes `config.toml` keys), `manager.rs` (Git marketplaces refresh when a session starts).                                                                                                                                           |
| MCP TypeScript SDK v2                        | <https://ts.sdk.modelcontextprotocol.io/v2/serving/http> and `/v2/servers/tools`; npm `@modelcontextprotocol/server` and `/client` 2.4.0: `createMcpHandler`, stateless per-request servers, `responseMode: "json"`, 2025 clients served by default.                                                                                                           |
| Local checks                                 | `claude` 2.1.337 (`plugin validate`, `marketplace add`, `install`, `configure --values-stdin`) and `codex-cli` 0.173.0 (`plugin marketplace add`, `plugin add`, `mcp get`), run against this repo in throwaway config folders.                                                                                                                                 |

## Web UI libraries and owned copies (read 2026-12-06)

Versions and licenses were checked in installed package metadata. Registry
provenance, hashes and edits are recorded in
`packages/ui/src/components/NOTES.md`; MIT texts are in its `LICENSES.md`.
These are the D58 choices. Since 2026-12-07 `apps/factory` uses Streamdown,
`@streamdown/code` and `rehype-harden` (through `markdown.tsx`) and the coss
toast; the rest is not used by an app yet.

- Streamdown `streamdown` 2.8.1 and `@streamdown/code` 2.0.1 (Apache-2.0),
  read 2026-12-06: https://github.com/vercel/streamdown.
- Shiki `shiki` 4.6.0 (MIT), read 2026-12-06:
  https://www.npmjs.com/package/shiki.
- `@pierre/diffs` 1.7.2 and `@pierre/trees` 1.1.1 (Apache-2.0), read 2026-12-06:
  https://www.npmjs.com/package/@pierre/diffs,
  https://www.npmjs.com/package/@pierre/trees. Diffs is unpatched today; T3 Code's
  runtime fixes must be carried before the viewer ships (Proposed, P31).
- `rehype-harden` 1.1.9 (MIT), read 2026-12-06: Streamdown's URL hardening
  step, which we configure ourselves because its defaults allow every URL.
  https://github.com/vercel-labs/markdown-sanitizers.
- `unified` 11.0.5 and `remark-parse` 11.0.0 (MIT), read 2026-12-06: plugin
  needed by the vendored `shared/proposedPlanText.ts`.
  https://github.com/unifiedjs/unified, https://github.com/remarkjs/remark.
- `anser` 2.3.6 (MIT), read 2026-12-06: https://www.npmjs.com/package/anser.
- `@shadcn/react` 0.3.1 (MIT), read 2026-12-06:
  https://www.npmjs.com/package/@shadcn/react.
- shadcn/ui registry, style `base-mira` (MIT, Copyright (c) 2023 shadcn),
  read 2026-12-06: `https://ui.shadcn.com/r/styles/base-mira/<item>.json`, for
  `attachment`, `bubble`, `code-block`, `use-highlighted-code` (also supplies
  `highlighter.tsx`), `item`, `marker`, `message`, `message-scroller`,
  `questionnaire`, `trace`.
- npm `shadcn` 4.24.1 `dist/tailwind.css`, read 2026-12-06: `scroll-fade` and
  `shimmer` utilities copied into `packages/ui/src/styles/agent.css` (MIT).
  https://www.npmjs.com/package/shadcn.
- coss ui registry toast (MIT, Copyright (c) 2025 coss.com and Origin UI),
  read 2026-12-06: https://coss.com/ui/r/toast.json.

## Official harness protocol code (read 2026-12-06)

- Claude Agent SDK `@anthropic-ai/claude-agent-sdk` 0.3.337, read 2026-12-06:
  `sdk.d.ts` (`settingSources`, `managedSettings`,
  `pathToClaudeCodeExecutable`); `package.json` (per-platform binary packages,
  `claudeCodeVersion` 2.1.337). Omitting `settingSources` loads all filesystem
  settings; `[]` disables them. The declaration also
  says loading CLAUDE.md requires the `project` source. License: Anthropic's legal agreements, not open source:
  https://code.claude.com/docs/en/legal-and-compliance.
  Package: https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk.

## Provider account login and terms (read 2026-12-05)

Quotes were checked on the live pages.

- Claude Code legal and compliance ("Authentication and credential use"): https://code.claude.com/docs/en/legal-and-compliance
- Claude Agent SDK overview (note under "Get started"): https://code.claude.com/docs/en/agent-sdk/overview
- Claude Agent SDK hosting (subprocess model; read 2026-12-05): https://code.claude.com/docs/en/agent-sdk/hosting
- Codex app-server (read 2026-12-05): https://learn.chatgpt.com/docs/app-server
- Codex authentication: https://learn.chatgpt.com/docs/auth (redirected from developers.openai.com/codex/auth)
- Pi RPC mode (read 2026-12-05): https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md
- Pi providers: https://unpkg.com/@earendil-works/pi-coding-agent@0.83.0/docs/providers.md
- Antigravity ACP (read 2026-12-05): https://antigravity.google/docs/cli/acp
- Agent Client Protocol introduction (read 2026-12-05): https://agentclientprotocol.com/overview/introduction
- Google Antigravity additional terms (item 6): https://antigravity.google/terms
- Vercel Sandbox credentials injection: https://vercel.com/changelog/safely-inject-credentials-in-http-headers-with-vercel-sandbox

## oxlint and oxfmt (read 2026-12-06)

The linter and formatter (D54), at the versions T3 Code pins. They replace Biome (D53).

- T3 Code's setup: root `vite.config.ts` `lint` and `fmt` blocks, `pnpm-workspace.yaml` catalog
  (`vite-plus: 1.8.0`), root `package.json` (`vp lint --report-unused-disable-directives`,
  `vp fmt`), `apps/web/vite.config.ts` (`react({ compiler: true })`), at `cba2f06`.
- vite-plus 1.8.0 pins `oxlint` `=1.94.0` and `oxfmt` `=0.79.0` (npm registry,
  `npm view vite-plus@1.8.0 dependencies`): https://registry.npmjs.org/vite-plus
- npm: https://registry.npmjs.org/oxlint, https://registry.npmjs.org/oxfmt (latest on
  2026-12-06: oxlint 1.96.0, oxfmt 0.81.0; we pin T3 Code's versions instead).
- Read in the installed packages, not on the web: `--help` of both tools
  (`--stdin-filepath`, `--check`, `--list-different`, `--ignore-pattern`,
  `--report-unused-disable-directives-severity`) and their `configuration_schema.json`
  (`options.reportUnusedDisableDirectives` is allowed only in the root config; overrides take
  `files`, `excludeFiles`, `plugins`, `jsPlugins`, `rules`, `env`, `globals`).
- Run on 2026-12-06, not read:
  - oxfmt from stdin returns the input unchanged, with exit code 0 and no warning, when the
    config ignores the path. It exits 2 on a syntax error.
  - oxfmt 0.79.0 with its defaults changes none of T3 Code's 3,824 `.ts`, `.tsx` and `.css`
    files under `apps/web/src` and `packages/` apart from the generated files T3 Code's `fmt`
    block ignores. Biome 2.6.10 with our old settings reformats 107 of them.
  - An override's `plugins` adds to the root plugins (the Next.js rules fire in `apps/` and the
    root rules still apply).
  - With T3 Code's rules minus its own plugins, the 53 vendored files checked in that run reported
    only 10 unused `t3code/` disable directives, and our own code reported nothing.

## Agent machines (read 2026-12-07)

Sources for the [agent machines plan](../plans/agent-machines/README.md) (P110–P117,
O48–O52; O47 settled by D96). Vendor pages were read on 2026-12-07 through Codex sweeps with live web search; a
separate checker re-read the pages that decide the ranking. Prices, limits and product states
change: re-read them before relying on a number.

**T3 Code at `cba2f06`** (paths relative to `_references/t3code`):

- Durability: `apps/server/src/persistence/Sqlite.ts` (pragmas), `apps/server/src/serverOwnership.ts`
  (ownership lock), `apps/server/src/orchestration-v2/EventSink.ts`, `EffectOutbox.ts`,
  `EffectWorker.ts`, `ProviderRuntimeRecoveryService.ts`, `RestartContinuation.ts`,
  `ProviderSessionManager.ts`, `apps/server/src/serverRuntimeStartup.ts`,
  `apps/server/src/persistence/Migrations.ts`, `packages/contracts/src/settings.ts`
  (`continueThreadsAfterServerUpdate`).
- Supervision and Docker: `apps/server/src/cloud/bootService.ts` (systemd unit),
  `apps/server/src/serviceLauncher.ts`, `apps/server/src/process/agentScope.ts`,
  `packages/shared/src/AgentScope.ts`, `apps/server/src/process/providerProcesses.ts`,
  `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`, `CodexAdapterV2.ts`,
  `apps/server/src/cli/config.ts` and `apps/server/src/policy/managedLimits.ts` (bind address), `apps/server/src/cloud/selfUpdate.ts`,
  `scripts/install.sh`, `scripts/npm-launcher/t3.mjs`, `.devcontainer/devcontainer.json`.
- Idle signal: `apps/server/src/background/KeepAwake.ts`,
  `apps/server/src/scheduledTasks/ScheduledTaskService.ts`.
- User docs: `docs/user/remote-access.md`, `docs/user/background-service.md`,
  `docs/internals/07_server-updates.md`.

**Google Cloud:**

- Pricing: https://cloud.google.com/products/compute/pricing/general-purpose,
  https://cloud.google.com/compute/disks-image-pricing, https://cloud.google.com/vpc/network-pricing.
- Disks and durability: https://docs.cloud.google.com/compute/docs/faq (Persistent Disk writes
  complete on stable media), https://docs.cloud.google.com/compute/docs/disks/persistent-disks,
  https://docs.cloud.google.com/compute/docs/disks/hyperdisks,
  https://docs.cloud.google.com/compute/docs/disks/about-regional-persistent-disk,
  https://docs.cloud.google.com/compute/docs/disks/repd-failover,
  https://docs.cloud.google.com/compute/docs/disks/scheduled-snapshots.
- Lifecycle and billing by state:
  https://docs.cloud.google.com/compute/docs/instances/instance-lifecycle,
  https://docs.cloud.google.com/compute/docs/instances/stop-start-instance,
  https://docs.cloud.google.com/compute/docs/instances/suspend-stop-reset-instances-overview,
  https://docs.cloud.google.com/compute/docs/instances/suspend-resume-instance,
  https://docs.cloud.google.com/compute/docs/instances/graceful-shutdown-overview,
  https://docs.cloud.google.com/compute/docs/instances/live-migration-process,
  https://docs.cloud.google.com/compute/docs/instances/idle-vm-recommendations-overview.
- Incidents: https://status.cloud.google.com/incidents/Xs2XTHzAVC9YnafnPyzj (europe-west2-b,
  2026-10-19), https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW (2025-06-12).

**Let's Encrypt (read 2026-12-10):**

- Matthew McPherrin, "6-day and IP Address Certificates are Generally Available"
  (2026-01-15): https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability.
  Short-lived certificates (160 hours, the `shortlived` ACME profile) and IP address
  certificates are generally available. Used by P120.

**AWS:** https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volume-types.html (durability),
https://docs.aws.amazon.com/ebs/latest/userguide/ebs-multi-az-volumes.html,
https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/how-ec2-instance-stop-start-works.html,
https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-stop-methods.html,
https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-recover.html,
https://docs.aws.amazon.com/ec2/latest/instancetypes/ec2-instance-quotas.html,
https://aws.amazon.com/ebs/pricing/, and AWS's public on-demand price file (published
2026-12-03).

**Azure:** https://learn.microsoft.com/en-us/azure/virtual-machines/states-billing,
https://learn.microsoft.com/en-us/rest/api/compute/virtual-machines/deallocate,
https://learn.microsoft.com/en-us/azure/virtual-machines/linux/scheduled-events, and the Azure
Retail Prices API (https://prices.azure.com/api/retail/prices).

**Fly.io:** https://docs.fly.io/apps/trouble-host-unavailable, https://docs.fly.io/volumes/overview,
https://docs.fly.io/volumes/snapshots, https://docs.fly.io/reference/fly-proxy-autostop-autostart,
https://docs.fly.io/machines/api/machines-resource, https://fly.io/pricing; Sprites:
https://docs.fly.io/sprites/concepts/lifecycle, https://fly.io/blog/sprites-block-device/,
https://docs.fly.io/sprites/sprites-2/overview,
https://sprites2-docs.fly.dev/features/always-on-compute/,
https://community.fly.io/t/sprite-restarts-by-itself-1-to-3-minutes-after-waking-from-idle-reproducible-sbd-storage/28796.

**VPS clouds:** https://docs.hetzner.com/cloud/billing/faq/, https://docs.hetzner.com/cloud/servers/faq/,
https://www.hetzner.com/cloud/general-purpose/, https://www.digitalocean.com/pricing/droplets,
https://docs.digitalocean.com/products/droplets/details/pricing/,
https://www.akamai.com/cloud/pricing/cpu, https://api.vultr.com/v2/plans.

**Agent sandbox platforms:** https://docs.e2b.dev/billing, https://www.daytona.io/docs/en/sandboxes.md,
https://modal.com/docs/guide/sandbox-resources, https://northflank.com/pricing,
https://northflank.com/blog/incident-report-october-30-security-incident,
https://cloud.morph.so/web/pricing, https://docs.runloop.ai/docs/transitions/overview,
https://docs.together.ai/docs/together-code-sandbox, https://docs.blaxel.ai/Sandboxes/Overview.md.

## Google Cloud access (read 2026-12-10)

Sources for [04: Access to Google Cloud](../plans/agent-machines/04-gcp-access.md) (D94, P118).
Read on 2026-12-10; the old `cloud.google.com/...` addresses now redirect to
`docs.cloud.google.com`. What the key holds was checked the same day with `testIamPermissions`.

- API keys: https://docs.cloud.google.com/docs/authentication/api-keys. A standard key "doesn't
  identify a principal", so IAM cannot authorize resource changes with it.
- Compute Engine roles: https://docs.cloud.google.com/compute/docs/access/iam.
  `roles/compute.admin` is full control of every Compute Engine resource; a VM that runs as a
  service account also needs `roles/iam.serviceAccountUser` on that account.
- Service account keys: https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys.
  Keep keys out of repos and temporary folders, rotate them, disable unused or leaked keys.

## Code server sign-ins (read 2026-12-10)

Sources for the sign-ins on code servers ([servers](../code/servers.md#sign-ins): D108, D109,
P128, P129 and P135). Quotes were checked on the live pages on 2026-12-10.

- `gh auth login`: https://cli.github.com/manual/gh_auth_login. `--scopes` is "Additional
  authentication scopes to request". `--insecure-storage` is "Save authentication credentials in
  plain text instead of credential store".
- What `gh` asks for by itself: `minimumScopes := []string{"repo", "read:org", "gist"}` in
  https://github.com/cli/cli/blob/v2.106.1/internal/authflow/flow.go, the source of the version
  the setup installed on 2026-12-10. The scopes given with `--scopes` are added to those.
- `gh auth logout`: https://cli.github.com/manual/gh_auth_logout. "By default, this command
  revokes the selected account's GitHub CLI OAuth token and removes its saved authentication
  locally." "If revocation fails, including when it cannot be confirmed, local credentials are
  kept so you can retry." `--no-revoke` is the logout that only removes the token on the
  machine.
- The release notes of gh 2.106.0 (released 2026-11-25):
  https://github.com/cli/cli/releases/tag/v2.106.0. "`gh auth logout` now revokes the selected
  account's GitHub CLI OAuth token before removing local credentials." Older versions do not: the
  help of gh 2.103.0, read in the installed tool, says "This command does not revoke
  authentication tokens." That help also names the other way to end the tokens: revoke "GitHub
  CLI" at https://github.com/settings/applications, which "will revoke all authentication tokens
  ever generated by the GitHub CLI across all your devices".
- GitHub's scopes for OAuth apps:
  https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps.
  `workflow` "Grants the ability to add and update GitHub Actions workflow files."
- Tried on a test server on 2026-12-10, not read: what `gh`, `codex` and `claude` print when a
  sign-in starts, and that each can be started without a terminal
  ([infra/code-server](../../infra/code-server/README.md#sign-ins-and-projects)). No sign-in was
  finished, so signing out of a signed-in tool was not tried.

## Other prior art

- OpenRig (`github.com/mvschwarz/openrig`, Apache-2.0, `@openrig/cli` on npm,
  studied at commit `448a0f3` (v0.7.29, 2026-12-05), read 2026-12-06): runs a
  team of coding agents on one machine, with a daemon, SQLite, a CLI, a TUI and
  an MCP server, on tmux. See [docs/factory-deprecated](../factory-deprecated/README.md)
  (deprecated, D63).
