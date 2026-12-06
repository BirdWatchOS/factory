# Server code guide

What is ready for the backend (the API server, the Workflow definitions, the runner and the
harness snapshot), where it lives, and what we still write. Prepared on 2026-12-06 under D60.
The design is in [docs/design](../design/README.md); this folder describes the code as it is
today.

## Where things stand

| Part                                   | Today                                                                                                                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server`                          | Still the `create-next-app` scaffold with hello-world routes. The Workflow, Sandbox, Redis and Better Auth SDKs are installed and pinned. `next.config.ts` is wrapped with `withWorkflow`. No workflow, route or table is written. |
| `packages/runner`                      | A typed package with the official protocol code for all four harnesses (D56), generated Codex types, and one vendored file. No runtime code.                                                                                       |
| `infra/harness-snapshot/versions.json` | The harness version pins. The install script is still planned.                                                                                                                                                                     |
| `scripts/codex-types.ts`               | `pnpm codex-types` generates the Codex protocol types from the pinned CLI.                                                                                                                                                         |
| `packages/contracts`, `packages/db`    | Planned. Not created.                                                                                                                                                                                                              |

`pnpm typecheck` covers `apps/server` and `packages/runner`. `pnpm build` builds the server,
including Workflow's generated routes.

## Pages

| Page                                                   | What it covers                                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| [api-server.md](./api-server.md)                       | `apps/server`: the installed SDKs, how Workflow is wired, the rules we found for Workflow and Vercel Sandbox.         |
| [runner.md](./runner.md)                               | `packages/runner`: the protocol code per harness, how to use it, the generated Codex types, the vendored diff parser. |
| [harness-snapshot.md](./harness-snapshot.md)           | The harness pins, how to bump them, and what the install script must do.                                              |
| [libraries.md](./libraries.md)                         | Every server-side package, its license, and the candidates and options we turned down.                                |
| [t3code-server-reading.md](./t3code-server-reading.md) | T3 Code's server files worth reading before we write each part, and what rule to take from each.                      |

## Rules that apply to all of it

- **Official code per harness** (D56). Use the harness's own SDK or generated types. Never copy
  or patch the Claude Agent SDK; its license is Anthropic's own.
- **Small helpers are rewritten** (D59). When we take an idea from T3 Code, Sandcastle or
  another project, we write our own code and link the source:
  `// After t3code@cba2f06 apps/server/src/<path>` or `// After sandcastle@37c2e1a3 src/<path>`.
- **Vercel calls stay behind small modules** (architecture rule 12). Their APIs change fast:
  `@vercel/sandbox` went from v1 to v5 in months.
- **No secrets in code, events, step arguments or logs** (rule 13).

## What we still write

The first code is still the phase 0 risk tests ([12](../design/12-roadmap.md)). They use these
packages directly. After them, in rough order:

1. `packages/contracts`: the wire types (schema library Open, O2; Zod recommended) for commands, events, items and capabilities.
2. `packages/db`: the Postgres schema and migrations ([07](../design/07-data-model.md)).
3. The API routes in `apps/server`: commands with receipts (P28), the SSE stream, the runner
   endpoints ([08](../design/08-api-and-streaming.md)).
4. The Workflow definitions: `sessionActivation` and its steps
   ([06](../design/06-orchestration.md), [api-server.md](./api-server.md)).
5. The runner: the event batcher and the Pi adapter first (Proposed, P17; Pi is the default harness, D40), then Codex, Claude Code and
   Antigravity ([runner.md](./runner.md)).
6. The harness snapshot install script ([harness-snapshot.md](./harness-snapshot.md)).
7. Sign-in with Better Auth, the GitHub App, the provider credential flows
   ([10](../design/10-security.md), [13](../design/13-provider-credentials.md)).
