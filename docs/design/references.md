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
- TanStack Start on Vercel: https://vercel.com/docs/frameworks/full-stack/tanstack-start
- Nitro Vite plugin on Vercel: https://vercel.com/kb/guide/nitro-vite-plugin
- Better Auth with TanStack Start: https://www.better-auth.com/docs/integrations/tanstack
- Better Auth cookies (cross-subdomain): https://www.better-auth.com/docs/concepts/cookies
- npm dist-tags checked: `@tanstack/react-start` 1.170.0, `@tanstack/react-router` 1.170.46, `nitro` 3.0 RC.

## Web UI libraries and owned copies (read 2026-12-06)

Versions and licenses were checked in installed package metadata. Registry
provenance, hashes and edits are recorded in
`packages/ui/src/components/NOTES.md`; MIT texts are in its `LICENSES.md`.
These are the D58 choices; the packages and copies exist but no app uses them yet.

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

## Other prior art

- OpenRig (`github.com/mvschwarz/openrig`, Apache-2.0, `@openrig/cli` on npm,
  studied at commit `448a0f3` (v0.7.29, 2026-12-05), read 2026-12-06): runs a
  team of coding agents on one machine, with a daemon, SQLite, a CLI, a TUI and
  an MCP server, on tmux. See [docs/factory-deprecated](../factory-deprecated/README.md)
  (deprecated, D63).
