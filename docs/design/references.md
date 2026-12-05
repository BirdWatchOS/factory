# References

All read on **2026-12-05** unless noted. Vercel products change quickly; recheck
before building against them.

## T3 Code

`github.com/pingdotgg/t3code`, commit `cba2f06bc7fcaf14eb6a43754a03415ba9652c5f`
(2026-12-04), local clone at `_references/t3code`. MIT license (code only);
`TRADEMARK.md` reserves the T3 names, logos and look.

| Topic | Files |
| --- | --- |
| Architecture rules | `AGENTS.md`, `docs/internals/00_glossary.md`, `01_architecture.md`, `03_providers.md` |
| Domain model, item kinds, capabilities, stream items | `packages/contracts/src/orchestrationV2.ts` |
| Adapter interface and events | `packages/provider-core/src/server/ProviderAdapter.ts` |
| Orchestrator, transaction, outbox, worker | `apps/server/src/orchestration-v2/Orchestrator.ts`, `EventSink.ts`, `EffectOutbox.ts`, `EffectWorker.ts` |
| Recovery and continuation | `ProviderRuntimeRecoveryService.ts`, `RestartContinuation.ts` (same folder) |
| Live delivery limits | `ThreadStream.ts`, `ThreadLiveEventCoalescer.ts`, `LiveStreamBudget.ts`, `WireProjection.ts` |
| Checkpoints | `apps/server/src/orchestration-v2/CheckpointService.ts`, `apps/server/src/checkpointing/CheckpointStore.ts`, `apps/server/src/vcs/GitVcsDriver.ts` |
| Cross-machine handoff (git bundle) | `apps/server/src/peer/handoff/HandoffGit.ts`, `ThreadHandoff.ts` |
| Portable context | `apps/server/src/orchestration-v2/ContextHandoffService.ts`, `packages/provider-core/src/server/handoffBudget.ts` |
| Claude Code | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`, `apps/server/src/provider/Drivers/ClaudeHome.ts`, `apps/server/src/claudeHistoryWorker.ts` |
| Codex | `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`, `apps/server/src/provider/codexLaunchArgs.ts`, `Drivers/CodexHomeLayout.ts`, `CodexManagedRuntime.ts`, `packages/effect-codex-app-server` |
| Pi | `packages/provider-pi/src/server/adapter.ts`, `mcpInjection.ts`, `usage.ts` |
| Antigravity | `apps/server/src/orchestration-v2/Adapters/AntigravityAdapterV2.ts`, `apps/server/src/provider/antigravityAuthSupport.ts`, `provider/acp/AntigravityAcpSupport.ts`, `provider/acp/AntigravitySessionFiles.ts` |
| Harness session discovery / import | `apps/server/src/project/AgentSessionScanner.ts`, `AgentSessionImporter.ts` |
| Client connection rules | `docs/internals/09_connection-runtime.md`, `packages/client-runtime/src/connection/` |
| Web UI rules and components | `docs/internals/10_web-ui.md`, `16_performance-regressions.md`, `apps/web/src/components/` |
| Project config | `docs/user/t3-json.md` |
| Secrets, MCP tools | `apps/server/src/secrets/`, `apps/server/src/mcp/` |

How these were read: four read-only Codex (`gpt-6.1-sol`) sweeps over the
checkout, with their key claims spot-checked against the source (checkpoint
ref prefix, 50 MiB handoff limit, 128-event replay cap, Codex `app-server`
args, Antigravity `acp` args, Claude Agent SDK version, Codex token-sharing
provider).

## Vercel

### Sandbox

- Snapshots: https://vercel.com/docs/sandbox/concepts/snapshots
- Persistent sandboxes: https://vercel.com/docs/sandbox/concepts/persistent-sandboxes
- Images (re-read 2026-12-05: Ubuntu, Node 24, Python 3.14; nightly managed-image releases): https://vercel.com/docs/sandbox/concepts/images
- Drives: https://vercel.com/docs/sandbox/concepts/drives
- Firewall and credentials brokering: https://vercel.com/docs/sandbox/concepts/firewall
- Managed credentials: https://vercel.com/docs/sandbox/concepts/credentials
- Authentication (OIDC, access tokens): https://vercel.com/docs/sandbox/concepts/authentication
- Regions: https://vercel.com/docs/sandbox/concepts/regions
- Lifecycle webhooks: https://vercel.com/docs/sandbox/lifecycle-webhooks
- Pricing and limits: https://vercel.com/docs/sandbox/pricing
- JavaScript SDK: https://vercel.com/docs/sandbox/sdk-reference (long page; partly summarized by the fetch tool)
- CLI: https://vercel.com/docs/sandbox/cli-reference
- `Sandbox.create` waits until ready (2026-10-08): https://vercel.com/changelog/sandbox-create-waits-until-ready
- Slow create-from-snapshot report, closed "not planned": https://github.com/vercel/sandbox/issues/361

### Workflow

- Docs home: https://workflow-sdk.dev/docs (useworkflow.dev redirects here), https://vercel.com/docs/workflow
- Workflows and steps: https://workflow-sdk.dev/docs/foundations/workflows-and-steps
- Hooks and webhooks: https://workflow-sdk.dev/docs/foundations/hooks
- Streaming: https://workflow-sdk.dev/docs/foundations/streaming
- Errors and retries: https://workflow-sdk.dev/docs/foundations/errors-and-retries
- Idempotency: https://workflow-sdk.dev/docs/foundations/idempotency
- Serialization: https://workflow-sdk.dev/docs/foundations/serialization
- `start`, `getRun`, `resumeHook`, `createHook`, `sleep`: https://workflow-sdk.dev/docs/api-reference/
- Next.js setup: https://workflow-sdk.dev/docs/getting-started/next
- Limits and pricing: https://vercel.com/docs/workflows/pricing
- Function duration limits: https://vercel.com/docs/functions/limitations

### Agent harnesses (beta; Claude Code and Codex experimental)

- Overview (read 2026-12-05): https://vercel.com/docs/agent-harnesses
- Claude Code (read 2026-12-05): https://vercel.com/docs/agent-harnesses/claude-code
- Codex (read 2026-12-05): https://vercel.com/docs/agent-harnesses/codex
- Pi: https://vercel.com/docs/agent-harnesses/pi
- OpenCode: https://vercel.com/docs/agent-harnesses/opencode
- Security: https://vercel.com/docs/agent-harnesses/security
- Self-hosting: https://vercel.com/docs/agent-harnesses/self-hosting
- `durable-harness` source (read 2026-12-05): https://github.com/vercel-labs/durable-harness
- Claude Agent SDK in a Sandbox (guide): https://vercel.com/kb/guide/using-vercel-sandbox-claude-agent-sdk

### Secrets on Vercel

- Sensitive environment variables: https://vercel.com/docs/environment-variables/sensitive-environment-variables
- OIDC federation to AWS: https://vercel.com/docs/oidc/aws

## Key storage

- AWS KMS pricing: https://aws.amazon.com/kms/pricing/
- KMS `GenerateDataKey`: https://docs.aws.amazon.com/kms/latest/APIReference/API_GenerateDataKey.html
- KMS `Decrypt`: https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html
- AWS Secrets Manager pricing: https://aws.amazon.com/secrets-manager/pricing/
- Secrets Manager quotas: https://docs.aws.amazon.com/secretsmanager/latest/userguide/reference_limits.html
- Google Cloud KMS pricing: https://cloud.google.com/kms/pricing
- WorkOS Vault: https://workos.com/docs/vault
- Third-party write-ups of the April 2026 Vercel incident (not primary sources):
  https://www.jamesperkins.dev/post/what-we-learnt-from-vercel-breach/,
  https://infisical.com/blog/learning-from-the-vercel-breach-a-secrets-security-playbook

## Web app: TanStack Start (read 2026-12-05)

- TanStack Start 1.0 announcement (2026-10-13): https://tanstack.com/blog/tanstack-start-1-0
- Migrating from the release candidate: https://tanstack.com/start/latest/docs/framework/react/migrate-from-release-candidate
- SPA mode (re-read 2026-12-05: static-shell rewrites, root loaders run at prerender): https://tanstack.com/start/latest/docs/framework/react/guide/spa-mode
- Selective SSR: https://tanstack.com/start/latest/docs/framework/react/guide/selective-ssr
- Static prerendering: https://tanstack.com/start/latest/docs/framework/react/guide/static-prerendering
- Hosting: https://tanstack.com/start/latest/docs/framework/react/guide/hosting
- TanStack Start on Vercel: https://vercel.com/docs/frameworks/full-stack/tanstack-start
- Nitro Vite plugin on Vercel: https://vercel.com/kb/guide/nitro-vite-plugin
- Workflow SDK supports TanStack Start (2026-06-16): https://vercel.com/changelog/workflow-sdk-now-supports-tanstack-start
- Better Auth with TanStack Start: https://www.better-auth.com/docs/integrations/tanstack
- Better Auth cookies (cross-subdomain): https://www.better-auth.com/docs/concepts/cookies
- npm dist-tags checked: `@tanstack/react-start` 1.170.0, `@tanstack/react-router` 1.170.46, `nitro` 3.0 RC, `workflow` 5.9.0, `better-auth` 1.7.29.

## Provider account login and terms (read 2026-12-05)

Quotes were checked on the live pages. See [13](./13-provider-credentials.md#which-harnesses-support-account-login-checked-2026-12-05).

- Claude Code legal and compliance ("Authentication and credential use"): https://code.claude.com/docs/en/legal-and-compliance
- Claude Agent SDK overview (note under "Get started"): https://code.claude.com/docs/en/agent-sdk/overview
- Claude Agent SDK hosting (subprocess model; read 2026-12-05): https://code.claude.com/docs/en/agent-sdk/hosting
- Claude Agent SDK TypeScript reference (read 2026-12-05): https://code.claude.com/docs/en/agent-sdk/typescript
- Claude Code authentication (`claude setup-token`): https://code.claude.com/docs/en/authentication
- Codex app-server (read 2026-12-05): https://learn.chatgpt.com/docs/app-server
- Codex TypeScript SDK README (read 2026-12-05): https://github.com/openai/codex/blob/main/sdk/typescript/README.md
- Codex authentication: https://learn.chatgpt.com/docs/auth (redirected from developers.openai.com/codex/auth)
- Sign in with ChatGPT for third-party apps: https://developers.openai.com/siwc
- Pi RPC mode (read 2026-12-05): https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md
- Pi SDK (read 2026-12-05): https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md
- Pi CLI (read 2026-12-05): https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli.md
- Pi's former repo, `github.com/badlogic/pi-mono`, redirects to `github.com/earendil-works/pi`.
- Pi providers: https://unpkg.com/@earendil-works/pi-coding-agent@0.83.0/docs/providers.md
- Antigravity ACP (read 2026-12-05): https://antigravity.google/docs/cli/acp
- Agent Client Protocol introduction (read 2026-12-05): https://agentclientprotocol.com/overview/introduction
- Google Antigravity additional terms (item 6): https://antigravity.google/terms
- Vercel Sandbox credentials injection: https://vercel.com/changelog/safely-inject-credentials-in-http-headers-with-vercel-sandbox

## Realtime transport (read 2026-12-05)

Checked by a second agent against the primary pages. See [15](./15-realtime-transport.md).

- WebSockets on Vercel Functions, GA (2026-10-20): https://vercel.com/changelog/websocket-support-is-now-generally-available
- Public beta (2026-06-22): https://vercel.com/changelog/websocket-support-is-now-in-public-beta
- WebSockets docs (Fluid compute, one instance per connection, closes at max duration, Redis for shared state): https://vercel.com/docs/functions/websockets
- `upgradeWebSocket()` in `@vercel/functions`: https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package
- Function limits and durations: https://vercel.com/docs/functions/limitations, https://vercel.com/docs/functions/configuring-functions/duration
- Function pricing (memory billed while open, CPU while working): https://vercel.com/docs/functions/usage-and-pricing
- Real-time presence with WebSockets and Redis on Vercel (fan-out pattern): https://vercel.com/kb/guide/real-time-presence-hono-react
- Sandbox exposed ports: https://vercel.com/docs/sandbox/examples/expose-a-port
- Workflow streaming: https://workflow-sdk.dev/docs/foundations/streaming; retention: https://vercel.com/docs/workflows/retention
- EventSource limits: https://developer.mozilla.org/en-US/docs/Web/API/EventSource
- Realtime services considered for a change signal or relay: Ably (https://ably.com/pricing), Pusher (https://pusher.com/channels/pricing/), Cloudflare Durable Objects (https://developers.cloudflare.com/durable-objects/platform/pricing/), Rivet (https://rivet.dev/pricing/), Electric (https://electric.ax/pricing). Hosted PartyKit shut down on 2026-10-23 (https://blog.partykit.io/posts/hosted-platform-shutdown).

## Upstash Redis and Better Auth (read 2026-12-05)

- Upstash pub/sub overview: https://upstash.com/docs/redis/commands/pub-sub/overview
- SUBSCRIBE needs a TCP connection: https://upstash.com/docs/redis/commands/pub-sub/subscribe
- PUBLISH works over REST and TCP: https://upstash.com/docs/redis/commands/pub-sub/publish
- Upstash Realtime on serverless (not used; for comparison): https://upstash.com/docs/realtime/features/serverless
- Vercel KB, publish and subscribe on Vercel: https://vercel.com/kb/guide/publish-and-subscribe-to-realtime-data-on-vercel
- Better Auth organization plugin (roles, teams, `allowUserToCreateOrganization`, `schema.modelName`; read 2026-12-05): https://better-auth.com/docs/plugins/organization
- Better Auth docs: https://www.better-auth.com/docs (TanStack Start integration and cookies listed above)
- Workflow hooks: registration happens when the workflow suspends, `hook.getConflict()` registers it, and a hook's promise should be created once and raced on every pass: https://workflow-sdk.dev/docs/api-reference/workflow/create-hook, https://workflow-sdk.dev/docs/foundations/hooks

## Other prior art

- Sandcastle (`github.com/mattpocock/sandcastle`, MIT, `@ai-hero/sandcastle`
  0.18.0, commit `8e75d9a`, 2026-12-04): a TypeScript library that runs coding
  agents in sandboxes, including Vercel. See
  [Sandcastle study](./14-sandcastle-study.md).
