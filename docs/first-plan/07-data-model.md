# 07 · Data model

**Decided:** the whole product runs on Postgres. Sessions, turns, the
timeline, members, and which sandbox belongs to which session are all rows in
Postgres. That is what lets the agent run on its own, and lets anyone with
access open a session from any device and see the same live state.

Large files go to Blob storage; Postgres keeps their keys, sizes and hashes.

Everything below the "Decided" line is **Proposed** unless marked otherwise.

## Entity map

```mermaid
erDiagram
  users ||--o{ workspace_members : "belongs to"
  workspaces ||--o{ workspace_members : has
  workspaces ||--o{ projects : owns
  users ||--o{ provider_accounts : owns
  projects ||--o{ sessions : has
  sessions ||--o{ session_members : shares
  users ||--o{ session_members : joins
  sessions }o--|| provider_accounts : "runs on"
  sessions ||--o{ session_activations : "sandbox lifetimes"
  sessions ||--o{ turns : has
  turns ||--o{ turn_attempts : tries
  turns ||--o{ items : contains
  items ||--o{ requests : "may open"
  sessions ||--o{ events : "timeline log"
  sessions ||--o{ inbox : "to the runner"
  sessions ||--o{ session_bundles : "saved state"
  session_activations }o--|| golden_images : "started from"
  turns ||--o| session_bundles : "settled into"
```

## Tables

### Identity and access

| Table | Key columns | Notes |
| --- | --- | --- |
| `users` | id, email, name, avatar, created_at | From sign-in (GitHub, Proposed). |
| `workspaces` | id, name, slug | A team. Phase 1 can have one. |
| `workspace_members` | workspace_id, user_id, role (`owner` / `member`) | Who can see the workspace's projects. |
| `session_members` | session_id, user_id, role (`owner` / `editor` / `viewer`), added_by | Who can open, write in, or only watch a session. Workspace members can be given default access. |

### Provider accounts (per user)

| Table | Key columns | Notes |
| --- | --- | --- |
| `provider_accounts` | id, user_id, harness, provider, kind (`api_key` / `oauth_token` / `auth_file`), login_method, active_activation_id (lease for materialized logins), label, account_hint, is_default, status (`active` / `needs_login` / `revoked`), invalid_reason, envelope-encryption fields, last_validated_at, last_used_at, rotated_at | **Decided:** each user connects their own accounts — **any number per user**. Full column list, storage (AWS KMS envelope encryption) and the re-login flow: [provider accounts](./13-provider-accounts.md). |
| `account_usage_events` | account_id, activation_id, session_id, at, outcome | Audit trail: which sandbox used which account, and how it went. |

### Projects and sessions

| Table | Key columns | Notes |
| --- | --- | --- |
| `projects` | id, workspace_id, name, repo_url, default_branch, setup (from `hatchery.json` or overrides), default_harness, default_model, region, idle_ttl_seconds | |
| `sessions` | id, project_id, created_by, title, harness, model, permission_mode, account_id, status, branch, base_commit, native_ref (json), latest_bundle_id, last_seq, created_at, archived_at | `account_id` says whose provider account the agent runs on. |
| … lease columns on `sessions` | lease_run_id, lease_generation, lease_expires_at | Which activation owns the session right now. Fencing: a runner or step with an older generation is rejected. |

**Session status** (what the sidebar shows):

```text
idle ─▶ starting ─▶ ready ⇄ running ⇄ waiting_for_input
  ▲                   │
  └──── sleeping ◀────┘ (sandbox stopped, state saved)
any ─▶ failed (needs attention) · any ─▶ archived
```

### Sandboxes: which sandbox belongs to which session

| Table | Key columns | Notes |
| --- | --- | --- |
| `session_activations` | id, session_id, generation, workflow_run_id, sandbox_name, sandbox_id, region, golden_image_id, account_id, status (`starting`, `restoring`, `ready`, `stopping`, `stopped`, `lost`), sandbox_deadline, acked_runner_seq, started_at, ready_at, stopped_at, stop_reason, active_cpu_ms, memory_mb, network_in, network_out | One row per sandbox lifetime. **This is the session ↔ sandbox mapping.** At most one row per session is not `stopped` / `lost` (partial unique index). The *Running* and *Settling* states in the activation figure are a `ready` activation whose current turn is running or settling; *Cold* means no open activation. `sandbox_deadline` is when the sandbox times out (the fast path needs 5 minutes left). `acked_runner_seq` is the newest runner event stored. |
| `golden_images` | id, region, snapshot_id, versions (json: harness CLIs, runner, SDKs), install_hash, status (`building`, `ready`, `retired`), created_at | Newest `ready` per region is used for new activations. |
| `project_images` (phase 2) | id, project_id, golden_image_id, commit, snapshot_id, status | |

### Turns and the timeline

| Table | Key columns | Notes |
| --- | --- | --- |
| `turns` | id, session_id, ordinal, author_id, input_message_id, status, queued_at, started_at, ended_at, outcome, error_class, settled_at, settlement_status, bundle_id, usage (json) | `author_id`: who sent it — matters when several people share a session. |
| `turn_attempts` | id, turn_id, ordinal, activation_id, reason (`initial`, `steer_restart`, `retry`, `recovery`), status, native_turn_ref, started_at, ended_at | |
| `items` | id, session_id, turn_id, kind, status, author_id (user items), position, payload (jsonb), text (for messages), updated_seq | The current state of each timeline entry. Upserted from events. |
| `requests` | id, session_id, turn_id, item_id, kind (`approval` / `question`), native_request_id, options (jsonb), status (`open`, `answered`, `expired`, `cancelled`), answered_by, answer (jsonb), answered_at | `answered_by` records which member approved. |
| `events` | session_id, seq, turn_id, type, payload (jsonb), activation_id, runner_seq, created_at | Append-only. `(session_id, seq)` is the primary key; only the API assigns `seq` ([08](./08-api-and-streaming.md#who-assigns-seq)). `(activation_id, runner_seq)` is unique for runner events: the runner numbers every event, and the API drops ones at or below the activation's `acked_runner_seq`, so a retried batch is stored once. Feeds live streams and reconnect replay. |
| `item_live_tail` | item_id, session_id, activation_id, rev, text (≤ ~4 KiB), updated_at | Newest output of a running command, a lossy preview. Each upload replaces the text and bumps `rev`, accepted only while the item is running in the current generation (checked in the same transaction). Deleted when the item, turn or activation ends; the sweeper removes orphans. Not an event. |
| `inbox` | id, session_id, turn_id, attempt_id, kind (`message`, `steer`, `interrupt`, `answer`), payload, author_id, client_id, status (`pending`, `delivered`, `consumed`), generation, deliverable_at, created_at | What the runner should do next. `client_id` makes sends idempotent. A message waits with `deliverable_at` empty until its turn starts. The runner gets rows that are deliverable and not acked, chosen by state, not by an id cursor. An interrupt names its turn and attempt. |
| `outbox` | id, kind (`wake`), session_id, created_at, attempts | The small transactional outbox that guarantees a workflow wake-up. |

**Turn status:**

![Turn status machine (queued, starting, running, waiting_for_input, completed, interrupted, failed, lost, cancelled) and the separate settlement track (pending, capturing, settled, failed)](images/turn-states.png)
*Figure: a turn has two tracks: its status (did the agent finish?) and its
settlement (was the bundle saved?). Only a person retries a lost turn.*

A turn can be `completed` with settlement `capturing`. The UI shows both.
The next turn starts only after settlement is `settled`, or after a member
chooses to continue without it.

### Saved state

| Table | Key columns | Notes |
| --- | --- | --- |
| `session_bundles` | id, session_id, turn_id, seq, harness, harness_version, golden_image_id, blob_prefix, files (json: name, bytes, sha256), git (json: base, branch, head, checkpoint_ref, index_ref), status (`uploading`, `ready`, `corrupt`, `deleted`), created_at | One per settled turn. |
| `attachments` | id, session_id, uploaded_by, blob_key, name, mime, bytes, sha256 | Mounted read-only at `/vercel/sandbox/attachments/<id>`. |
| `outputs` | id, item_id, blob_key, bytes, truncated | Full command output, fetched on demand. |

## Events vs items

Two views of the same timeline:

- **`events`** is the ordered log. Every change gets the next `seq` for its
  session. Clients use it to catch up: "give me everything after seq 812".
- **`items`** is the current state. Opening a session reads items, not the
  whole event log.

The API writes both in one transaction when it receives a runner batch:
append events, upsert items, bump `sessions.last_seq`. The snapshot route reads
`items` and `last_seq` in one read-only `REPEATABLE READ` transaction. So a
snapshot of `items` at `last_seq = N` plus events after `N` is always
consistent. (T3 Code
does the same with projections committed with their events.)

### Retention

- Text appends are compacted: once an item is complete, its many
  `item.text_appended` events can be deleted, because the item row holds the
  final text. Keep lifecycle events (turn started, ended, request opened,
  answered).
- Clients far behind (cursor older than the retained log) get a fresh
  snapshot. T3 Code caps replay at 128 events / 1 MiB for the same reason.

## Postgres choices

- **Provider:** Neon through the Vercel Marketplace (serverless driver, works
  from Functions). **Proposed.**
- **Schema tool:** Drizzle (TypeScript schema in `packages/db`). **Proposed.**
- **Live tail:** the SSE route reads `events` by `(session_id, seq)` when a
  Redis doorbell rings, with a 2 s check as a safety net. Index-only. See
  [API and streaming](./08-api-and-streaming.md).
- **Redis (Decided: D17, D18, D20):** signals and short-lived state only: doorbells,
  presence, rate limits. Nothing in Redis is needed to rebuild a session.
  `packages/db` has one helper that commits a write and then rings the
  doorbell; every write path uses it.
- **Row-level access:** every query goes through a helper that joins
  `session_members` / `workspace_members`. No query reads a session without a
  user check.
