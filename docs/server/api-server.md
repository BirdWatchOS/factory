# `apps/server`

`apps/server` becomes the HTTP API, the SSE stream and the Workflow definitions (D21). Today it
is the `create-next-app` scaffold (Next.js 16.5 route handlers, port 3001) with the backend
SDKs installed. Before writing Next.js code here, read the guide in
`apps/server/node_modules/next/dist/docs/` ([AGENTS.md](../../apps/server/AGENTS.md)).

## Installed SDKs

| Package              | Version | License    | For                                                                   | Design                                          |
| -------------------- | ------- | ---------- | --------------------------------------------------------------------- | ----------------------------------------------- |
| `workflow`           | 5.9.0   | Apache-2.0 | Workflow SDK: `sessionActivation` and its steps                       | D3, [06](../design/06-orchestration.md)         |
| `@opentelemetry/api` | 1.10.0  | Apache-2.0 | Peer of `workflow`                                                    |                                                 |
| `@vercel/sandbox`    | 5.2.0   | Apache-2.0 | Create, find and stop session sandboxes; run the runner               | D3, D5, [04](../design/04-sandbox-lifecycle.md) |
| `@upstash/redis`     | 1.41.1  | MIT        | Publish change signals after each commit                              | D17, D18, D20                                   |
| `ioredis`            | 6.1.1   | MIT        | Subscribe to change signals in the SSE route and the runner long-poll | D18, D20                                        |
| `better-auth`        | 1.7.29  | MIT        | Member sign-in                                                        | [10](../design/10-security.md)                  |

All are exact pins. Only `workflow` is used by code today: `next.config.ts` wraps the config with
`withWorkflow()` (below). The others are not used yet. Not installed yet: a Postgres driver and
migration tool (with `packages/db`), and the candidates in [libraries.md](./libraries.md).

## Workflow wiring

`next.config.ts` is wrapped with `withWorkflow()` from `workflow/next`, as Workflow's Next.js
guide says. This enables the `"use workflow"` and `"use step"` directives. `next build` now
also emits two routes:

```text
ƒ /.well-known/workflow/v1/flow
ƒ /.well-known/workflow/v1/webhook/[token]
```

Their generated files land in `src/app/.well-known/workflow/v1/`, which carries its own
`.gitignore` (`*`), so they are never committed. If we add a `proxy.ts` (Next.js 16's
middleware), its matcher must exclude `.well-known/workflow/`, or Workflow's internal requests
break. Workflow's docs for this version are in `apps/server/node_modules/workflow/docs/`.

## Rules found while preparing (all Proposed)

### One activation per session: Workflow's idempotent start (P52)

Start `sessionActivation` with a start hook whose token names the session:

```ts
import { resumeHook, start } from "workflow/api";
import { HookConflictError, HookNotFoundError } from "workflow/errors";

await start(sessionActivation, [sessionId], {
  hook: { token: `ses:${sessionId}:activation` },
});
```

- The hook is created atomically with the run. A second start with the same token throws
  `HookConflictError` naming the owner (`conflictingRunId`): resume the owner's hook instead.
  If that throws `HookNotFoundError`, the owner just ended: start again.
- When an activation stops, it releases the lease, then disposes its start hook (which frees
  the token at once), then checks for queued turns and starts the next activation itself.
- The Postgres lease, generation and fencing stay the record. The hook only stops duplicate
  runs. Risk test R6 checks the races (start hook, dispose, a message during stop).

### Idempotency keys (P55)

When an outside API takes an idempotency key and the call has no name of its own, pass the
step's `stepId` from `getStepMetadata()` (import from `workflow`). It stays the same across the
step's retries. Sandbox names (`ses-<id>-g<gen>`) and Blob paths are already deterministic.

### Event limits

The Local World caps a run at 25,000 events (`WORKFLOW_MAX_EVENTS`); Vercel's ceiling is on
Vercel's Workflow pricing page. QuickJS runs (`WORKFLOW_VM=quickjs`, or `runtime: 'quickjs'` in
`start()`) snapshot and are exempt from the default limit. One run per activation (06) stays
the plan regardless.

### Sandbox handles (P51)

- Never retry with `Sandbox.getOrCreate`. On a retry, call `Sandbox.get({ name })` (`resume`
  defaults to false) and read `sandbox.status` (`pending`, `running`, `stopping`, `stopped`,
  `failed`, `aborted`, `snapshotting`).
- A stopped `ses-<id>-g<gen>` sandbox is lost: delete it and create a new one. Never resume it.
  Keep `persistent: false`; a persistent sandbox auto-resumes on the first call that needs a
  running session.
- Use `sandbox.currentSession()` for `extendTimeout` and runner commands.
- Vercel's "session" is one VM boot of a sandbox, never a Hatchery session.
- Dedupe lifecycle webhooks on the event type plus the VM session id, plus `expiresAt` for
  expiring events.

Keep every `@vercel/sandbox` call behind one small module (architecture rule 12).

### Redis

Publish with `@upstash/redis` (HTTP). Subscribe with `ioredis` (a TCP connection) in the SSE
route and the runner long-poll. Do not use `@upstash/realtime`. Connection limits and idle
timeouts are for risk test R9.

## T3 Code to read first

T3 Code's server is Effect and SQLite throughout, so nothing in it is copied except
`Diffs.ts`. Its rules are still worth reading before each part:
[t3code-server-reading.md](./t3code-server-reading.md).
