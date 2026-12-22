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

## Web app: Next.js (read 2026-12-16)

Sources for [Web app and clients](./09-webapp.md) (D141). These docs ship with Next.js 16.5.2
in `apps/factory/node_modules/next/dist/docs/`.

- `app/guides/keeping-pages-static.md` covers keeping output static at each stage of navigation.
- `app/api-reference/file-conventions/route-segment-config/ensureStatic.md` covers the static requirement and build checks.
- `app/guides/single-page-applications.md` covers loading data and rendering in the browser.
- `app/guides/preventing-flash-before-hydration.md` covers applying the theme before the first paint.
- `app/api-reference/file-conventions/error.md` covers error screens for route segments.

## Hosting on Vercel (read 2026-12-16)

Source for hosting (Proposed, P85).
Vercel changes quickly. Recheck limits before relying on them.

- `apps/factory/vercel.json` sets the Next.js framework preset, the build command,
  the function region and the two scheduled jobs.

## Postgres, live updates and scheduled jobs (read 2026-12-15)

Sources for the database (D126, D128, P128, P131, O41), live updates (D127, P127) and scheduled jobs (P129).

- `@upstash/realtime` 1.2.3 uses Redis Streams over HTTP and serves server-sent events
  through a handler in the web app's `GET /api/realtime` route, where the app checks
  the session before the stream opens. The backend publishes the dot-separated event
  `factory.changed` on channels named `factory:<site host>:people` and
  `factory:<site host>:board:<board key>` (D127, P127).
  [npm](https://www.npmjs.com/package/@upstash/realtime),
  [source](https://github.com/upstash/realtime),
  [docs](https://upstash.com/docs/realtime/overall/getstarted).
- node-postgres (`pg` 8.23). The backend uses a `Pool` and sends parameterized queries
  with placeholders `$1` through `$n` (D128).
  [Docs](https://node-postgres.com), [source](https://github.com/brianc/node-postgres).
- PGlite 0.6.3 (`@electric-sql/pglite`) is Postgres compiled to WebAssembly.
  The backend's tests run it in the Node process (P131). [Docs](https://pglite.dev).
- Neon hosts the production and dev databases (Postgres 19 on AWS `us-east-2`, D126).
  Instant restore (point-in-time restore, PITR) restores a branch to an earlier state
  within its history window. The window length is Open (O41).
  [Docs](https://neon.com/docs), [branch restore](https://neon.com/docs/introduction/branch-restore).
- Vercel Schedules is in Beta on all plans. A static schedule in `vercel.json` has
  a `schedule` (a cron expression) and one target. A `path` target sends an HTTP request
  to that path on the deployment. The path must start with `/`. Only path targets
  accept `requestMethod`, which can be GET or POST and defaults to POST. Vercel sends
  the project's `CRON_SECRET` with requests to path targets. A run can fire more than
  once, so handlers must be safe to run twice. The web app's scheduled jobs are configured
  in `apps/factory/vercel.json` (P129).
  [Docs](https://vercel.com/docs/schedules),
  [configuration](https://vercel.com/docs/schedules/configuration).
- Vercel's CDN strips `stale-while-revalidate` and `s-maxage` from a response whose only cache
  header is `Cache-Control`. With `CDN-Cache-Control` or `Vercel-CDN-Cache-Control` also set,
  it passes `Cache-Control` to the browser unchanged; `Vercel-CDN-Cache-Control` reaches neither
  the browser nor other CDNs. The file route's previews use this (board 12, Files and uploads).
  Read 2026-12-20: [cache-control headers](https://vercel.com/docs/caching/cache-control-headers),
  [CDN cache](https://vercel.com/docs/caching/cdn-cache).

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
  https://www.npmjs.com/package/shiki. `packages/ui` depends on `shiki` 4.6.0 directly, pinned
  to the version `@streamdown/code` uses, for its language and theme tables.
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

**Decided (D54).** The repo uses the linter and formatter versions T3 Code pins.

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

- Next.js integration, read 2026-12-16 from `apps/factory/node_modules/workflow/docs/`:
  `getting-started/next.mdx` shows how to set it up. `api-reference/workflow-next/with-workflow.mdx`
  covers `withWorkflow` from `workflow/next`.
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

## Harness machines (read 2026-12-15)

Sources for [17 · Running a harness on a machine](./17-harness-machines.md) and auto-continue in
[16](./16-harness-sandbox.md#auto-continue) (D130–D134, D136–D140, P132–P141).

**Claude Code:**

- Legal and compliance: https://code.claude.com/docs/en/legal-and-compliance.
  "Authentication and credential use", in full: "Developers building products or services that
  interact with Claude's capabilities, including those using the Agent SDK, should use API key
  authentication through Claude Console or a supported cloud provider. Anthropic does not permit
  third-party developers to offer Claude.ai login into their own applications, or to route
  requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover,
  developers may not collect, store, or intermediate Claude.ai credentials or session tokens —
  sign-in to a Claude account must complete through Anthropic's own flow." It adds that this does
  not "prevent an end user from signing in to the unmodified Claude Code binary with their own
  Claude subscription, including where a platform hosts Claude Code", and sends questions about
  permitted sign-in methods to Anthropic's sales team. It lets a company use its own API key "for use by the customer's own authorized users".
  "Can customers offer Claude Code in their products?": the binary must not be modified, and
  customers "may not pay for, resell, or intermediate Claude usage on their end users' behalf".
  "Acceptable use": plan usage limits "assume ordinary, individual usage of Claude Code and the
  Agent SDK".
- Agent SDK overview: https://code.claude.com/docs/en/agent-sdk/overview. "Unless previously
  approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits
  for their products, including agents built on the Claude Agent SDK. Use the API key
  authentication methods described in the Quickstart instead."
- Authentication: https://code.claude.com/docs/en/authentication. `claude auth login`, the sign-in
  link and the `Paste code here if prompted` prompt, one sign-in for each config folder
  (`CLAUDE_CONFIG_DIR`), "Using Claude Code doesn't extend the login", `claude auth status --text`
  for when a subscription login expires, and the order Claude Code picks credentials in (`ANTHROPIC_API_KEY`
  before a subscription login; always the key in a run without a terminal).
  On Linux the login is `.credentials.json` (mode 0600) in `~/.claude`, or in `CLAUDE_CONFIG_DIR`
  when it is set. In the Agent SDK and `-p` mode, `ANTHROPIC_API_KEY` always wins when it is
  present. `claude setup-token` makes a one-year token that it saves nowhere.
- CLI reference: https://code.claude.com/docs/en/cli-reference. `claude auth login` takes
  `--claudeai` (the default), `--console`, `--email` and `--sso`. `claude auth status` prints JSON,
  and exits 0 when signed in and 1 when not.
- Troubleshooting: https://code.claude.com/docs/en/troubleshoot-install. "Parallel sessions on one
  machine share a saved login and coordinate its renewal so that only one process refreshes the
  token at a time." A copied `.credentials.json` breaks the login.
- Checked by running the Claude Code 2.1.346 that the Agent SDK 0.3.346 bundles, with a scratch
  config folder: `claude auth login` runs with no terminal and no browser. It prints the sign-in
  link and `Paste code here if prompted >` on stdout and reads one line. A code without its `#` gets
  "Copy all of it, including the # in the middle.", and a wrong code exits 1.

**Vercel Workflow** (`workflow` 5.10.1):

- Pricing and limits: https://vercel.com/docs/workflows/pricing. No limit on how long a run lasts or
  a sleep waits. At most 25,000 events per run on the Node.js runtime.
- Function limits: https://vercel.com/docs/functions/limitations and
  https://vercel.com/docs/functions/configuring-functions/duration. A step runs inside one function
  call, so the function's maximum duration bounds it: 300 seconds on Hobby, 800 on Pro.
- The package's own docs, in `apps/factory/node_modules/workflow/docs/`:
  `foundations/workflows-and-steps.mdx` (`sleep()` suspends without using resources),
  `foundations/errors-and-retries.mdx` (a step is retried up to 3 times; `RetryableError` and
  `FatalError`), `foundations/idempotency.mdx` (a step's body can run more than once) and
  `api-reference/workflow-globals.mdx` (`crypto.randomUUID()` in a workflow function gives the same
  value on replay).

**Vercel Sandbox:**

- Pricing and quotas: https://vercel.com/docs/sandbox/pricing. The longest Vercel run is 45 minutes
  on Hobby and 24 hours on Pro and Enterprise. Each sandbox has a 64 GB disk. Pro allows at most 8
  vCPUs and 16 GB of memory.

**Compute Engine:**

- Instance lifecycle: https://docs.cloud.google.com/compute/docs/instances/instance-lifecycle.
  A stopped (`TERMINATED`) machine bills no CPU or memory; disks bill while they exist.
- Stopping and starting: https://docs.cloud.google.com/compute/docs/instances/stop-start-instance.
  `sudo shutdown -h now` shuts a Linux guest down cleanly. A machine starts again only once it has
  fully stopped (`TERMINATED`).
- Instance resource: https://docs.cloud.google.com/compute/docs/reference/rest/v1/instances.
  `lastStartTimestamp` is the "Last start timestamp in RFC3339 text format".
- Identity-Aware Proxy TCP forwarding: https://docs.cloud.google.com/iap/docs/using-tcp-forwarding.
  SSH to machines that have no external IP address, through a tunnel from the range
  `35.235.240.0/20`, which "contains all IP addresses that IAP uses for TCP forwarding".
- Cloud NAT: https://docs.cloud.google.com/nat/docs/overview. Machines without external addresses
  reach the internet, and Cloud NAT "doesn't allow unsolicited inbound connections".
- Creating a VM: https://docs.cloud.google.com/compute/docs/instances/create-start-instance. The
  permissions each part of a create needs: `compute.instances.create`, `compute.subnetworks.use`,
  `compute.subnetworks.useExternalIp`, `compute.instances.setMetadata`,
  `compute.instances.setLabels`, `compute.instances.setServiceAccount` and `compute.disks.create`.
- Starting a VM through the REST API:
  https://docs.cloud.google.com/compute/docs/reference/rest/v1/instances/start. An optional
  `requestId`, a non-zero UUID, makes Google ignore a repeat of a request it already completed. How
  long Google remembers one is not documented.
- Waiting for an operation:
  https://docs.cloud.google.com/compute/docs/reference/rest/v1/zoneOperations/wait. It waits at most
  2 minutes, on a best-effort basis, and can return before the operation is done.
- Reading an operation:
  https://docs.cloud.google.com/compute/docs/reference/rest/v1/zoneOperations/get.
  `GET .../projects/{project}/zones/{zone}/operations/{operation}`, which needs the permission
  `compute.zoneOperations.get`. Finished operations are kept for a limited time, which the page
  does not give.
- Handling API responses:
  https://docs.cloud.google.com/compute/docs/api/how-tos/api-requests-responses. A changing request
  returns an Operation, and "Your request is not complete until the `Operation` resource's status
  returns as `DONE`"; then the operation shows whether there were errors. `get` returns at once, so
  the caller reads it again.
- Resource availability errors:
  https://docs.cloud.google.com/compute/docs/troubleshooting/troubleshooting-resource-availability.
  For the REST API, "the error details appear in the operation's `error.errors[]` array".
- Startup scripts on Linux:
  https://docs.cloud.google.com/compute/docs/instances/startup-scripts/linux. A `startup-script`
  value of up to 256 KB, run as root by the guest environment on every boot, once the network is up.
- Custom metadata: https://docs.cloud.google.com/compute/docs/metadata/setting-custom-metadata. At
  most 256 KB for each value, 128 bytes for each key and 512 KB in all.
- The metadata server: https://docs.cloud.google.com/compute/docs/metadata/overview and
  https://docs.cloud.google.com/compute/docs/metadata/querying-metadata. "Any process that can query
  the metadata URL has access to all values in the metadata server", and "You must sandbox any
  process that shouldn't be able to access the metadata server." Its addresses are `169.254.169.254`
  and `fd20:ce::254`.
- OS images: https://docs.cloud.google.com/compute/docs/images/os-details. Debian 12 is the family
  `debian-12` in `debian-cloud`, supported until 2028-06-30.
- Prices: a balanced persistent disk is about $0.10 per GiB-month in `us-central1`
  (https://cloud.google.com/compute/disks-image-pricing). An external IPv4 address in use costs
  $0.005 an hour (https://cloud.google.com/vpc/network-pricing). E2 machines get no sustained use
  discounts (https://docs.cloud.google.com/compute/docs/sustained-use-discounts). Google's own
  machine price page was too large to read; `e2-standard-4` at about $0.134 an hour in `us-central1`
  comes from a third-party tracker:
  https://www.economize.cloud/resources/gcp/pricing/compute-engine/e2-standard-4/.
- Client packages, from npm: `@google-cloud/compute` 7.11.0 is 118 MB unpacked, and each of its
  clients loads a 12 MB protobuf JSON file (https://www.npmjs.com/package/@google-cloud/compute).
  `google-auth-library` 11.4.1 is 804 KB (https://www.npmjs.com/package/google-auth-library).
- `@googleapis/compute` 51.0.0, read 2026-12-16 from the published package
  (https://www.npmjs.com/package/@googleapis/compute): Google's client for Compute Engine's REST
  API, under the Apache-2.0 license. Its main entry, `build/index.js`, loads the alpha, beta,
  preview and v1 APIs; `build/v1.js` holds v1 alone. Its README says the library is in maintenance
  mode and points new applications to `@google-cloud/compute`.
- Vercel OIDC with Google Cloud: https://vercel.com/docs/oidc/gcp. Signing in to Google Cloud with
  Vercel's identity tokens instead of a key, which v1 leaves out.

**Upstash Redis:**

- REST API: https://upstash.com/docs/redis/features/restapi. It has no blocking commands, such as
  BLPOP or a blocking XREAD, so the supervisor polls.
- Prices: https://upstash.com/pricing/redis and https://upstash.com/docs/redis/overall/pricing.
  $0.20 per 100,000 commands, with 500,000 free a month. The docs do not say how the commands inside
  a script call count.
- ACL users: https://upstash.com/docs/redis/commands/server/acl-setuser. A Redis user limited to
  some keys, for the Redis user for each machine that v1 leaves out.

**Node.js:**

- Release index: https://nodejs.org/dist/index.json. The newest Node 24 was v24.24.0 (LTS), released
  2026-12-07. The startup script installs the official tarball, because Debian 12 ships Node 18
  (https://sources.debian.org/api/src/nodejs/).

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

## Board completeness: Slack, Linear and file storage (read 2026-12-20)

Sources for [board 12](../plans/board/12-completeness.md) (D142–D145, P142–P159). Vendor features,
prices and limits change: re-read them before relying on them.

### Testing in the browser

- agent-browser, Vercel's browser CLI for agents, version 0.35.1: https://github.com/vercel-labs/agent-browser
  at `bc164e7`. Its guide ships with the CLI (`agent-browser skills get core`): sessions, the
  encrypted sign-in vault (`auth save`, `auth login`), `a11y` (an axe-core scan), `vitals`,
  `set viewport`, `set media`, `set offline`, `errors`, `console` and `record`. Used by the `e2e`
  skill.

### Slack, the chat benchmark

- Keyboard shortcuts: https://slack.com/help/articles/201374536
- Activity view: https://slack.com/intl/en-ie/help/articles/46751260742035-Introducing-the-new-Activity-view-in-Slack
- Search modifiers: https://slack.com/help/articles/202528808-Search-in-Slack
- Files: https://slack.com/help/articles/201330736-Add-files-to-Slack
- Pausing notifications, status and away: https://slack.com/help/articles/214908388
- Unreads: https://slack.com/help/articles/226410907
- Saving items for later: https://slack.com/help/articles/360042650274
- Accessibility: https://slack.com/help/articles/4455747966739-Accessibility-in-Slack
- Enterprise security: https://slack.com/resources/why-use-slack/slacks-enterprise-security-features
- AI features (left out here): https://api.slack.com/help/articles/25076892548883
- Recent features: https://slack.com/intl/en-in/whats-new,
  https://slack.com/blog/news/slack-feature-drop-november2026,
  https://slack.com/blog/news/slack-feature-drop-october2026

### Linear, the task benchmark

- Docs home: https://linear.app/docs
- Teams: https://linear.app/docs/teams. Each team has its own identifier, workflow, triage and
  cycles; teams can be private on the Business and Enterprise plans.
- Creating issues, templates, sub-issues, due dates: https://linear.app/docs/creating-issues.md,
  https://linear.app/docs/issue-templates.md, https://linear.app/docs/parent-and-sub-issues.md,
  https://linear.app/docs/due-dates.md
- Display options and views: https://linear.app/docs/display-options.md,
  https://linear.app/docs/custom-views.md
- Inbox and triage: https://linear.app/docs/inbox.md, https://linear.app/docs/triage.md,
  https://linear.app/changelog/2026-09-03-priority-inbox
- Search: https://linear.app/docs/search.md
- Projects, cycles and estimates: https://linear.app/docs/projects.md,
  https://linear.app/docs/use-cycles.md, https://linear.app/docs/estimates.md
- Left out here: https://linear.app/docs/initiatives.md, https://linear.app/docs/timeline.md,
  https://linear.app/docs/insights.md, https://linear.app/docs/sla.md,
  https://linear.app/changelog/2024-12-05-recurring-issues
- Agents and integrations: https://linear.app/docs/agents-in-linear.md,
  https://linear.app/docs/mcp.md, https://linear.app/docs/github,
  https://linear.app/docs/api-and-webhooks.md. The GitHub page: a pull request links through the
  issue ID in its branch name, title, description or commits; closing words such as "fixes" move
  the issue on merge, while "ref" or "part of" do not; with several linked pull requests, the
  status moves only when the last one reaches the state; each move is a team setting.
- Roles, audit log and export: https://linear.app/docs/members-roles.md,
  https://linear.app/docs/audit-log.md, https://linear.app/docs/exporting-data.md
- Notifications: https://linear.app/docs/notifications. A person is subscribed to an issue they
  create, are assigned or are mentioned in. The status-changes category covers completions,
  cancellations, urgent-priority changes and changes to blocking relationships. Notifications
  always show in the inbox; nobody is notified of their own actions; email digests wait and are
  sent only for what is still unread.

### File storage on AWS

- Vercel OIDC to AWS: https://vercel.com/docs/oidc/aws. The team issuer is
  `https://oidc.vercel.com/<team slug>`, the audience `https://vercel.com/<team slug>`, and `sub`
  is `owner:<team>:project:<project>:environment:<environment>`. `awsCredentialsProvider` comes
  from `@vercel/oidc-aws-credentials-provider`. Vercel sets `AWS_REGION` to the function's region,
  so the code sets the bucket's region itself. Its example uploads from the browser with a
  presigned POST.
- Vercel Functions limits: https://vercel.com/docs/functions/limitations. Request bodies up to
  4.5 MB.
- Vercel Skew Protection: https://vercel.com/docs/skew-protection. On by default for projects
  made after 2024-11-19 on Pro and Enterprise. With Next.js it keeps only the framework's own
  requests (static files, client navigations, prefetches and Server Actions) on the deployment
  that served the page; plain `fetch` calls reach the latest one. Maximum age 12 hours by default
  on Pro, one day on Enterprise. Used for the switch to the new inbox in board 12.
- GuardDuty Malware Protection for S3:
  https://docs.aws.amazon.com/guardduty/latest/ug/gdu-malware-protection-s3.html and
  https://docs.aws.amazon.com/guardduty/latest/ug/how-malware-protection-for-s3-gdu-works.html.
  It can be turned on without the rest of GuardDuty; optional tagging writes
  `GuardDutyMalwareScanStatus` (`NO_THREATS_FOUND`, `THREATS_FOUND`, `UNSUPPORTED`,
  `ACCESS_DENIED`, `FAILED`), which a bucket policy can use to refuse reads.
- S3 GetObject: https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html. A signed link
  can override only `Cache-Control`, `Content-Disposition`, `Content-Encoding`,
  `Content-Language`, `Content-Type` and `Expires`; `X-Content-Type-Options` is not among them.
- S3 events in CloudTrail:
  https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html. Object
  reads and writes are data events, which CloudTrail logs only when set up to.
- S3 CopyObject: https://docs.aws.amazon.com/AmazonS3/latest/API/API_CopyObject.html.
  `x-amz-copy-source-if-match` copies only if the source's ETag matches. Tags are copied by
  default (`x-amz-tagging-directive` is `COPY`).
- Configuring GuardDuty Malware Protection for a bucket:
  https://docs.aws.amazon.com/guardduty/latest/ug/configuring-malware-protection-for-s3-guardduty.html.
  Protection can be limited to object prefixes.
- HTTP caching, RFC 9111: https://www.rfc-editor.org/rfc/rfc9111.html. A `private` response may
  be stored by the browser's own cache; after `max-age` it must be checked again, and a `304`
  lets the stored copy be reused. `Clear-Site-Data: "cache"`:
  https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Clear-Site-Data, available
  across browsers since September 2023; what else it clears varies by browser.
- S3 PutObject: https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html. A write to an
  existing key replaces the object unless versioning or Object Lock is on. That a signed POST form
  can be used again until it expires is unverified: AWS's POST pages did not load on 2026-12-20.

### Workflows and notifications

- Vercel Workflows: https://vercel.com/docs/workflows. Workflows records each run's steps, inputs,
  outputs, sleeps and errors automatically, and team owners can read the decrypted run data. Used
  for keeping the Linear key out of the import's workflow data in board 12.
- MDN, Notification tag: https://developer.mozilla.org/en-US/docs/Web/API/Notification/tag.
  Notifications that share a tag are linked, and one can replace another so the screen doesn't
  fill with similar ones.

### Search and phone push

- PostgreSQL, Controlling text search:
  https://www.postgresql.org/docs/current/textsearch-controls.html. `websearch_to_tsquery`
  ignores `tsquery` operators, weight labels and prefix-match labels in its input; `to_tsquery`
  takes `*` after a word for prefix matching.
- WebKit, Web Push for web apps on iOS and iPadOS:
  https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/. From iOS and iPadOS
  16.4, a web app added to the Home Screen may ask for push permission, after a tap.

### Packages (npm registry, read 2026-12-20)

`@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post` and `@aws-sdk/s3-request-presigner` 3.1194.0;
`@vercel/oidc-aws-credentials-provider` 4.0.5; `@upstash/ratelimit` 2.2.4; `@dnd-kit/core` 6.3.1;
`fractional-indexing` 4.0.0; `file-type` 22.4.0; `image-size` 2.4.0; `sharp` 0.35.6; `web-push` 4.0.0;
`@legendapp/list` 3.10.0; `@daypicker/react` 10.0.3; `chrono-node` 2.10.3;
`@better-auth/sso`, `@better-auth/scim` and `@better-auth/passkey`
1.7.31, which need `better-auth` 1.7.31.
