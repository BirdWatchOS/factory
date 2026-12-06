# 07 · Data model

**Decided (D10):** the whole product runs on Postgres. Sessions, turns, the
timeline, members, and which sandbox belongs to which session are all rows in
Postgres. That is what lets the agent run on its own, and lets anyone with
access open a session from any device and see the same live state.

**Proposed (P16):** large files go to private Blob storage; Postgres keeps
their keys, sizes and hashes.

Schema details below are **Proposed** unless marked Decided or Open.

## Entity map

```mermaid
erDiagram
  users ||--o{ organization_members : "belongs to"
  organizations ||--o{ organization_members : has
  organizations ||--o{ projects : owns
  users ||--o{ provider_credentials : owns
  users ||--o{ command_receipts : sends
  projects ||--o{ sessions : has
  sessions ||--o{ session_members : shares
  users ||--o{ session_members : joins
  sessions }o--|| provider_credentials : "runs on"
  sessions ||--o{ session_activations : "leases won"
  sessions ||--o{ turns : has
  turns ||--o{ turn_attempts : tries
  turns ||--o{ items : contains
  items ||--o{ requests : "may open"
  sessions ||--o{ events : "timeline log"
  sessions ||--o{ harness_inputs : "to the harness host"
  sessions ||--o{ session_bundles : "saved state"
  session_activations }o--o| harness_snapshots : "started from"
  turns ||--o| session_bundles : "saved into"
```

## Tables

### Identity and access

| Table                  | Key columns                                                                   | Notes                                                                                                                                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                | id, email, name, avatar, created_at                                           | From sign-in (GitHub, Proposed).                                                                                                                                                                                              |
| `organizations`        | id, name, slug, logo, metadata, created_at                                    | **Decided (D26):** the organization owns projects and sessions; phase 1 has one, created by us. **Proposed:** Better Auth organization plugin (`organization` model), with `allowUserToCreateOrganization: false`, teams off. |
| `organization_members` | id, organization_id, user_id, role (`owner` / `admin` / `member`), created_at | **Proposed:** Better Auth `member` model; access to the organization's projects. **Decided (D27):** session access follows [security](./10-security.md#user-sign-in-and-access).                                              |
| `session_members`      | session_id, user_id, role (`owner` / `editor` / `viewer`), added_by           | **Decided (D27):** session roles govern access under the [access rules](./10-security.md#user-sign-in-and-access).                                                                                                            |

**Proposed:** generate the auth tables from Better Auth's schema. Map its
models to `users`, `auth_sessions` (`session`, including the active-organization
field), `auth_accounts` (`account`, for GitHub sign-in links), `verification`
and the plugin's `invitations` table. Map `organization` and `member` to
`organizations` and `organization_members` with `schema.modelName` too.
`auth_accounts` stores sign-in links, separate from provider credentials.

### Provider credentials (per user)

| Table                     | Key columns                                                                                                                                                                                                                                                                                                                     | Notes                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider_credentials`    | id, user_id, harness, provider, kind (`api_key` / `oauth_token` / `auth_file`), login_method, active_activation_id (login lease for copied login files), label, credential_hint, is_default, status (`active` / `invalid` / `revoked`), invalid_reason, envelope-encryption fields, last_validated_at, last_used_at, rotated_at | **Decided (D12, D13, D28):** each member may save several credentials: API keys or account logins. An `invalid` credential prompts a new sign-in or a replacement key. **Proposed (P13):** envelope encryption in Postgres. **Open (O6):** key store, leaning AWS KMS. Full columns and reconnect flow: [provider credentials](./13-provider-credentials.md). |
| `credential_usage_events` | credential_id, activation_id, session_id, at, outcome                                                                                                                                                                                                                                                                           | Audit trail: which sandbox used which credential, and how it went.                                                                                                                                                                                                                                                                                            |

### Projects and sessions

| Table                         | Key columns                                                                                                                                                                                     | Notes                                                                                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projects`                    | id, organization_id, name, repo_url, default_branch, setup (from `hatchery.json` or overrides), default_harness, default_model, region, idle_ttl_seconds                                        |                                                                                                                                                                                                          |
| `sessions`                    | id, project_id, created_by, title, harness, model, permission_mode, credential_id, status, branch, base_commit, harness_session_ref (json), latest_bundle_id, last_seq, created_at, archived_at | `harness` defaults to `pi` (Decided, D40). `credential_id` selects the provider credential under the [switching rules](./13-provider-credentials.md#choosing-a-credential-for-a-session) (Decided, D29). |
| … lease columns on `sessions` | lease_run_id, lease_generation, lease_expires_at                                                                                                                                                | Which activation holds the lease. Fencing rejects a runner or step with an older generation. **Decided (D23):** lease expiry and renewal follow [orchestration](./06-orchestration.md#steps-and-waits).  |

**Decided (D32):** `sessions.permission_mode` holds only a mode that a
per-call gate enforces before the tool runs (a `native` or
`harness-policy` gate), and the session shows the effective mode. The rule
is in
[harness adapters](./05-harness-adapters.md).

**Session status** (Decided, D30; what the sidebar shows):

```text
new ─▶ starting ─▶ ready ⇄ running ⇄ waiting_for_input
         ▲            │
         └─ stopped ◀─┘ (sandbox stopped, state saved)
any ─▶ failed (needs attention) · any ─▶ archived
```

`new` means created with no activation yet. A session never returns to `new`.
An activation that stops before it has a sandbox, for example because its
credential is `invalid`, leaves the session `failed`.

### Sandboxes: which sandbox belongs to which session

| Table                         | Key columns                                                                                                                                                                                                                                                                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session_activations`         | id, session_id, generation, workflow_run_id, sandbox_name, sandbox_id, region, harness_snapshot_id, credential_id, status (`starting`, `restoring`, `ready`, `stopping`, `stopped`, `lost`), sandbox_deadline, acked_runner_seq, started_at, ready_at, stopped_at, stop_reason, active_cpu_ms, memory_mb, network_in, network_out | **Decided (D23):** one row per activation under the [lease lifecycle](./06-orchestration.md#steps-and-waits). Sandbox columns are empty if no sandbox was created, for example with `stop_reason = invalid`. **This is the session ↔ sandbox mapping.** At most one row per session is not `stopped` / `lost` (Proposed partial unique index). `credential_id` records the starting credential ([switching rules](./13-provider-credentials.md#choosing-a-credential-for-a-session), Decided, D29). _Running_ and _Saving_ in the activation figure mean a `ready` activation whose turn is running or saving; _No sandbox_ means no open activation. `sandbox_deadline` is the timeout (direct start needs 5 minutes left). `acked_runner_seq` is the newest runner event stored. |
| `harness_snapshots`           | id, region, vercel_snapshot_id, versions (json: third-party harnesses, runner, SDKs), base_image_digest (Proposed, P53), install_hash, status (`building`, `ready`, `retired`), created_at                                                                                                                                        | **Proposed (P53):** record the managed base image digest with the harness versions. New activations use the newest `ready` harness snapshot per region. `vercel_snapshot_id` is Vercel's id; `harness_snapshot_id` elsewhere points at this row (Decided naming, D31).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `project_snapshots` (phase 2) | id, project_id, harness_snapshot_id, commit, vercel_snapshot_id, status                                                                                                                                                                                                                                                           |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

### Turns and the timeline

| Table                  | Key columns                                                                                                                                                                                                                                                                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `turns`                | id, session_id, ordinal, author_id, input_message_id, retry_of (nullable), status, queued_at, started_at, ended_at, outcome (`completed`, `interrupted`, `failed`, `cancelled`, `lost`), error_class, saved_at, save_status (`capturing`, `saved`, `failed`, `skipped`), bundle_id, usage (json) | `author_id` records who sent it. `retry_of` points to the lost or failed turn in this session ([retry rules](./06-orchestration.md#lost-turns), Decided, D22). **Decided (D25):** `completed` means success only.                                                                                                                                                                                                                                                                                                                          |
| `turn_attempts`        | id, turn_id, ordinal, activation_id, reason (`initial`, `steer_restart`), status (`running`, `superseded`, `ended`), native_turn_ref, started_at, ended_at                                                                                                                                       | See [steer-restart mechanics](./05-harness-adapters.md#the-runner) (Decided, D22) and [recovery](./06-orchestration.md#waking-a-session).                                                                                                                                                                                                                                                                                                                                                                                                  |
| `items`                | id, session_id, turn_id, kind, status, author_id (user items), position, payload (jsonb), text (for messages), updated_seq                                                                                                                                                                       | The current state of each timeline entry. Upserted from events.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `requests`             | id, session_id, turn_id, item_id, kind (`approval` / `question`), native_request_id, options (jsonb), status (`pending`, `resolved`, `expired`, `cancelled`), answered_by, answer (jsonb), answered_at, closed_at                                                                                | **Proposed (P54):** `options` preserves harness ids and labels unchanged (Decided, D45), with optional normalized `kind` (`allow_once`, `allow_always`, `reject_once`, `reject_always`) only when the harness states it. `answered_by` records which member answered the approval or question. A member's answer leaves the status `pending` until the harness takes it (`resolved`); `closed_at` is set when the status leaves `pending` (T3 Code: `resolvedAt`). See the [glossary](./02-glossary.md#sessions-and-turns) (Decided, D45). |
| `events`               | session_id, seq, turn_id, type, payload (jsonb), activation_id, runner_seq, created_at                                                                                                                                                                                                           | Append-only. `(session_id, seq)` is the primary key; only the API assigns `seq` ([08](./08-api-and-streaming.md#who-assigns-seq)). `(activation_id, runner_seq)` is unique for runner events: the runner numbers every event, and the API drops ones at or below the activation's `acked_runner_seq`, so a retried batch is stored once. Feeds live streams and reconnect replay.                                                                                                                                                          |
| `command_output_tails` | item_id, session_id, activation_id, rev, text (≤ ~4 KiB), updated_at                                                                                                                                                                                                                             | Newest output of a running command, a lossy preview. Each upload replaces the text and bumps `rev`, accepted only while the item is running in the current generation (checked in the same transaction). Deleted when the item, turn or activation ends; the recovery job removes orphans. Not an event.                                                                                                                                                                                                                                   |
| `harness_inputs`       | id, session_id, turn_id, attempt_id, kind (`message`, `steer`, `interrupt`, `answer`), payload, author_id, client_id, status (`pending`, `delivered`, `consumed`), generation, deliverable_at, created_at                                                                                        | What the harness host should do next; every host takes the same harness input (D38). `client_id` correlates the row with its [command receipt](./08-api-and-streaming.md#commands) (Proposed, P28). A message waits with `deliverable_at` empty until its turn starts. Rows are chosen by state: deliverable and not acked, without an id cursor. An interrupt names its turn and attempt. **Decided (D33):** `consumed` follows the [runner ack rule](./05-harness-adapters.md#the-runner).                                               |
| `outbox`               | id, kind (`wake`), session_id, created_at, attempts                                                                                                                                                                                                                                              | The small transactional outbox that guarantees a workflow wake-up.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `command_receipts`     | user_id, client_id, route, request_hash, status_code, result (jsonb), created_at; primary key (user_id, client_id)                                                                                                                                                                               | **Proposed (P28):** stores the first command result under the [receipt rules](./08-api-and-streaming.md#commands).                                                                                                                                                                                                                                                                                                                                                                                                                         |

**Turn status:**

![Turn status machine with outcomes completed, interrupted, failed, lost, cancelled: starting exits to running, cancelled, interrupted, failed, queued or lost; waiting_for_input is entered for an approval or question and exits to running, interrupted or lost; save track capturing, saved, failed, skipped](images/turn-states.png)
_Figure: a turn has two tracks: its status (has it ended, and how?) and its
save state (was the bundle saved?). Only a person retries a lost turn, and
a [retry is a new turn](./06-orchestration.md#lost-turns) (Decided, D22, D25)._

**Decided (D25):** a turn ends when the agent stops, with outcome `completed`
(success only), `interrupted`, `failed`, `cancelled` or `lost`; it is saved
when its session bundle is stored. Every outcome is recorded by one `turn.ended` event.
The runner reports `completed`, `interrupted`, `failed`, or `cancelled` when
it drops a prompt. The API writes the event for a queued turn cancelled in
the database; the API or workflow writes it for `lost`. A late event cannot
change a turn that already has an outcome.

**Decided (D33):** `starting` can end `cancelled`, `interrupted` or `failed`
under [interrupt and harness handling](./05-harness-adapters.md#the-runner),
or return to `queued` or become `lost` under the
[recovery condition](./06-orchestration.md#waking-a-session).

`waiting_for_input` is entered for an approval or question and may also end
`interrupted` or `lost`.

**Decided (D25):** a turn can have ended, for example with outcome
`completed`, while `save_status` is `capturing`. The UI shows the outcome
when the turn ends, then “Saved” when the bundle is stored.
Saving means the API stores the bundle and diff, points the session at the
bundle and appends `turn.saved` in one transaction, then resumes
`turn:<id>:saved`. A turn that never reached the harness gets
`save_status = skipped`; a lost turn's attempt is marked `ended` and its
`save_status = failed` without waiting.

**Proposed (P11):** in the same activation, the next turn waits for the last
turn that ran to be saved or its save skipped, unless a session editor or
session owner continues without saving. A new activation restores the latest
saved bundle and does not wait.

### Saved state

| Table             | Key columns                                                                                                                                                                                                                                                        | Notes                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `session_bundles` | id, session_id, turn_id, ordinal, harness, harness_version, harness_snapshot_id, blob_prefix, files (json: name, bytes, sha256), git (json: base_commit, branch, head, checkpoint_ref, index_ref), status (`uploading`, `ready`, `corrupt`, `deleted`), created_at | One per saved turn. `ordinal` numbers bundles; only session events use `seq` (Decided naming, D31). |
| `attachments`     | id, session_id, uploaded_by, blob_key, name, mime, bytes, sha256                                                                                                                                                                                                   | Mounted read-only at `/vercel/sandbox/attachments/<id>`.                                            |
| `outputs`         | id, item_id, blob_key, bytes, truncated                                                                                                                                                                                                                            | Full command output, fetched on demand.                                                             |

## Events vs items

Two views of the same timeline:

- **`events`** is the ordered log. Every change gets the next `seq` for its
  session. Clients use it to catch up: "give me everything after seq 812".
- **`items`** is the current state. Opening a session reads items, not the
  whole event log.

The API writes both in one transaction when it receives a runner batch:
append events, upsert items, bump `sessions.last_seq`. The session-state route
reads `items` and `last_seq` in one read-only `REPEATABLE READ` transaction. So a
session state with `items` at `last_seq = N` plus events after `N` is always
consistent. (T3 Code does the same with projections committed with their events.)

### Retention

- Text appends are compacted: once an item is complete, its many
  `item.text_appended` events can be deleted, because the item row holds the
  final text. Keep lifecycle events (turn started, ended, request opened,
  answered).
- Clients far behind (cursor older than the retained log) get a fresh
  session state. T3 Code caps replay at 128 events / 1 MiB for the same reason.

## Postgres choices

- **Postgres service:** Neon through the Vercel Marketplace (serverless driver, works
  from Functions). **Proposed (P16).**
- **Schema tool:** Drizzle (TypeScript schema in `packages/db`). **Proposed (P16).**
- **Live stream (Proposed, P9):** the SSE route reads `events` by
  `(session_id, seq)` after a Redis change signal, with a 2 s check as a
  safety net (Decided, D20). Index-only. See
  [API and streaming](./08-api-and-streaming.md).
- **Redis (Decided: D17, D18, D20):** signals and short-lived state only: change signals,
  presence, rate limits. Nothing in Redis is needed to rebuild a session.
  `packages/db` has one helper that commits a write and then publishes a
  change signal; every write path that appends events or makes a harness input row
  deliverable uses it. The signal carries no content; readers read Postgres.
  Event signals on `ses:<id>:events` carry `lastSeq`; harness input signals use
  `ses:<id>:harness-input`. A failed publish never fails a write.
- **Row-level access (Decided, D27):** queries follow the
  [access rules](./10-security.md#user-sign-in-and-access).
