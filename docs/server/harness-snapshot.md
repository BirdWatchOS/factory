# Harness snapshot pins

The harness snapshot is the sandbox snapshot every session starts from: the base image plus
our pinned harnesses ([04](../design/04-sandbox-lifecycle.md), P3). Today only the version pins
exist. The install script is planned.

## `infra/harness-snapshot/versions.json`

| Harness     | Package                           | Version | Notes                                                                              |
| ----------- | --------------------------------- | ------- | ---------------------------------------------------------------------------------- |
| Claude Code | `@anthropic-ai/claude-agent-sdk`  | 0.3.337 | Bundles the `claude` CLI 2.1.337 per platform. The snapshot uses that binary only. |
| Codex       | `@openai/codex`                   | 0.174.0 | The generated types in `packages/runner` come from this version.                   |
| Pi          | `@earendil-works/pi-coding-agent` | 1.8.0   | Runs as `pi --mode rpc`. The runner imports its types only.                        |
| Antigravity | `agy` (not on npm)                | 1.5.16  | Runs as `agy acp`. Install source still to be confirmed in the risk tests.         |

## Bumping a harness

The same version is written in more than one place. Change them together, in one commit:

| Harness     | Change                                                                                                                                    | Then                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Codex       | `versions.json` and `@openai/codex` in `packages/runner/package.json`                                                                     | `pnpm install`, `pnpm codex-types`, read the type diff, `pnpm typecheck`                             |
| Claude Code | `versions.json` (both `version` and `cli`) and `@anthropic-ai/claude-agent-sdk` in `packages/runner/package.json`; its peers if they move | `pnpm install`, `pnpm typecheck`, re-read `settingSources` and `managedSettings` in `sdk.d.ts` (P50) |
| Pi          | `versions.json` and `@earendil-works/pi-coding-agent` in `packages/runner/package.json`                                                   | `pnpm install`, `pnpm typecheck`, re-read Pi's `docs/rpc*.md`                                        |
| Antigravity | `versions.json`; `@agentclientprotocol/sdk` if the ACP version moves                                                                      | `pnpm typecheck`                                                                                     |

`scripts/codex-types.ts` refuses to run when `versions.json` and `packages/runner` disagree on
the Codex version, or when the installed version differs. Nothing checks the other three yet;
a small check script is worth adding when the install script is written.

## What the install script must do (planned)

- Start from a Vercel managed image **pinned by digest**, and record the digest in
  `harness_snapshots` with the harness versions (P53, Proposed).
- Put our pinned harnesses **first on `PATH`**. Vercel's universal image ships Claude Code and
  Pi and updates them nightly, so without this the runner could start an unpinned copy. The
  smoke test checks which binary actually runs.
- Install the Claude Code binary from the Agent SDK's platform package, not a separate CLI.
- Set up the fixed paths (P2): `/vercel/sandbox/workspace` and `/vercel/sandbox/home/<harness>`.
  Each harness home starts with no allow rules. Pi's gate extension goes in Pi's harness home,
  never the workspace.
- Never write a credential into the snapshot (rule 13).
