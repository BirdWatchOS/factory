# Server libraries

Every server-side package we pinned on 2026-12-06, the candidates we found but did not install,
and the options we turned down. Licenses were read from each installed `package.json`.

## Installed

| Package                           | Version | License           | Where                               | For                                                                          |
| --------------------------------- | ------- | ----------------- | ----------------------------------- | ---------------------------------------------------------------------------- |
| `workflow`                        | 5.9.0   | Apache-2.0        | `apps/server`                       | Workflow SDK (D3)                                                            |
| `@opentelemetry/api`              | 1.10.0  | Apache-2.0        | `apps/server`                       | Peer of `workflow`                                                           |
| `@vercel/sandbox`                 | 5.2.0   | Apache-2.0        | `apps/server`                       | Session sandboxes (D3, D5)                                                   |
| `@upstash/redis`                  | 1.41.1  | MIT               | `apps/server`                       | Publish change signals (D18, D20)                                            |
| `ioredis`                         | 6.1.1   | MIT               | `apps/server`                       | Subscribe to change signals (D18, D20)                                       |
| `better-auth`                     | 1.7.29  | MIT               | `apps/server`                       | Member sign-in                                                               |
| `@anthropic-ai/claude-agent-sdk`  | 0.3.337 | Anthropic's terms | `packages/runner`                   | Claude Code adapter (D56)                                                    |
| `@anthropic-ai/sdk`               | 1.17.0  | Apache-2.0        | `packages/runner`                   | Peer of the Agent SDK                                                        |
| `@modelcontextprotocol/sdk`       | 1.32.2  | MIT               | `packages/runner`                   | Peer of the Agent SDK                                                        |
| `zod`                             | 4.6.7   | MIT               | `packages/runner`                   | Peer of the Agent SDK and the ACP SDK; recommended schema library (Open, O2) |
| `@agentclientprotocol/sdk`        | 2.12.1  | Apache-2.0        | `packages/runner`                   | Antigravity adapter (D56)                                                    |
| `@earendil-works/pi-coding-agent` | 1.8.0   | MIT               | `packages/runner` (dev, types only) | Pi adapter types (D56)                                                       |
| `@openai/codex`                   | 0.174.0 | Apache-2.0        | `packages/runner` (dev)             | Generates the Codex types (D56)                                              |

The Agent SDK's `LICENSE.md` reads: "© Anthropic PBC. All rights reserved. Use is subject to
the Legal Agreements outlined here: https://code.claude.com/docs/en/legal-and-compliance." We
depend on it; we never copy, patch or redistribute its files. The generated Codex types come
from Apache-2.0 code.

If O2 picks Zod, `packages/contracts` should share one `zod` version with the runner, because
the ACP SDK and the Agent SDK take `zod` as a peer.

## Candidates (not installed)

Found during the review. Add one when the work that needs it starts, pinned exactly.

| Package                                                                            | Version checked       | License    | For                                                                                                                          |
| ---------------------------------------------------------------------------------- | --------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `@octokit/auth-app`, `@octokit/rest`, `@octokit/webhooks`                          | 8.3.1, 22.0.1, 14.3.0 | MIT        | The GitHub App (P15): installation tokens, branches and PRs, webhook signatures.                                             |
| `oauth4webapi`                                                                     | 3.8.9                 | MIT        | The ChatGPT PKCE sign-in and server-side refresh behind the Codex token broker ([13](../design/13-provider-credentials.md)). |
| `@aws-sdk/client-kms` with `node:crypto` AES-256-GCM, or `@aws-crypto/client-node` | 5.0.2 (the latter)    | Apache-2.0 | Envelope encryption for stored credentials (P13, O6). Either way, no home-made format.                                       |
| `@upstash/ratelimit`                                                               | 2.2.4                 | MIT        | Rate limits in Redis (rule 2 allows them).                                                                                   |
| `pino`                                                                             | 10.4.0                | MIT        | API and runner logs with redact paths, so "never in logs" (rule 13) is enforced by config.                                   |
| `eventsource-parser`                                                               | —                     | MIT        | SSE parsing in `packages/client-core`, under our own fetch reader and single retry owner.                                    |
| gitleaks rules                                                                     | —                     | MIT        | Secret scans (P47), optionally over log lines and bundles. Not trufflehog (AGPL-3.0).                                        |
| Workflow's Local World                                                             | (in `workflow`)       | Apache-2.0 | A base for risk test R6's race tests, since it supports atomic start hooks. Its test API is unverified.                      |

Versions were read from npm on 2026-12-06. Re-check them before installing.

## Turned down

| Option                                                                                                                         | Why                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ACP as the one wire for every harness                                                                                          | `codex-acp` silently falls back to Codex's auto review and invents option ids, breaking D45. Native adapters keep full fidelity (D56).                                                                                        |
| `claude-agent-acp`, `codex-acp` as dependencies                                                                                | Same reasons, plus an extra process and version pin per harness. Read them as references.                                                                                                                                     |
| A generic config-driven ACP adapter                                                                                            | The per-harness work (D32 enforcement, resume proof, capture allow-list, auth, snapshot install) remains either way.                                                                                                          |
| `vscode-jsonrpc`                                                                                                               | No newline framing; Codex leaves out `"jsonrpc"`. Our client is about 150 lines.                                                                                                                                              |
| Building on a whole product (OpenHands, the OpenCode server, Terragon, Coder Tasks, Vibe Kanban, happy, Sandcastle and others) | Each one bypasses or auto-answers approvals, rewrites the harness's options, or keeps the record outside Postgres. Sandcastle is ideas only (D57).                                                                            |
| durable-harness, Durable Streams                                                                                               | Move the record or the stream out of Postgres and our SSE (D10, P23).                                                                                                                                                         |
| `@upstash/realtime`                                                                                                            | We subscribe with `ioredis` (D18).                                                                                                                                                                                            |
| Vercel sandbox OIDC for runner auth                                                                                            | The runner token is already firewall-injected and never sits in the sandbox. OIDC forwarding would put every runner call, 25 s long-polls included, through a TLS-terminating forward whose long-poll behavior is unverified. |
| A per-session Vercel Drive as a restore cache                                                                                  | A second restore path to build and test; one writer, regional, not transactional after a VM loss. Revisit only if restoring bundles proves slow (P1).                                                                         |
| A sync-script mode for generated types                                                                                         | Generated files are never hand-edited, so file sets, 3-way merge and the brand check add nothing. `pnpm codex-types` is its own script.                                                                                       |
