-- Task runs (D150, D155; docs/plans/board/04-tasks.md, "Send to agent"): Claude Code working on
-- one task, on one of the sender's own machines, through the chat's Vercel Workflow chat turns.
-- A run is one or more chat turns of one harness session; its session has kind 'task' and is
-- reached only through the task run routes, never /chat. Each runner start gets a task token of
-- its own (tokens.kind 'task'), tied to the board, the task and the run, that ends 12 hours after
-- it was made and is revoked when a chat turn of the run ends. Times are milliseconds. Only new
-- columns with defaults or nulls, a new table, a new index and a wider token kind check, so the
-- code deployed before it keeps working.
alter table harness_sessions
  add column kind text not null default 'chat' check (kind in ('chat', 'task'));

create table task_runs (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  task_n bigint not null,
  session_id text not null references harness_sessions (session_id),
  sent_by text not null,                 -- the sender's principal, user:<handle>
  actor text not null,                   -- user:<handle>+task-run
  host text not null check (host in ('sandbox', 'machine')),
  machine_id uuid references machines (id),
  model text not null,
  auth_method text not null check (auth_method in ('api_key', 'subscription')),
  note text,
  prompt text not null,                  -- the first message as sent
  state text not null check (state in ('queued', 'starting', 'working', 'waiting', 'ended')),
  asking boolean not null default false, -- the agent asked in the current turn
  pending_from bigint,                   -- first mentioning reply not yet given to a turn
  turns integer not null default 0,
  turn_id text,                          -- the current chat turn, until its end is applied
  turn_started_at bigint,                -- when the current chat turn was started
  status_before text,                    -- the task's status before the run moved it, or null
  moved_seq bigint,                      -- seq of the run's own task.status_changed, or null
  queued_at bigint,
  started_at bigint,
  ended_at bigint,
  outcome text check (outcome in ('completed', 'stopped', 'failed', 'lost', 'limit', 'expired')),
  stopped_by text,
  error text,
  cost_usd numeric(10, 4) not null default 0, -- the turns' reported cost, for display
  seen_at bigint                         -- the sender or assignee opened the task after the end
);
create unique index task_runs_one_open on task_runs (board_id, task_n) where ended_at is null;
create index task_runs_task on task_runs (board_id, task_n, started_at desc);
create index task_runs_session on task_runs (session_id);
create index task_runs_open_sender on task_runs (sent_by) where ended_at is null;
create index task_runs_queue on task_runs (board_id, queued_at) where state = 'queued';
-- The Inbox's Run ended reason: ended runs nobody opened since.
create index task_runs_unseen on task_runs (board_id, task_n)
  where ended_at is not null and seen_at is null;

alter table tokens drop constraint tokens_kind_check;
alter table tokens add constraint tokens_kind_check check (kind in ('person', 'service', 'task'));
alter table tokens
  add column board_id uuid references boards (id) on delete cascade,
  add column task_n bigint,
  add column run_id uuid references task_runs (id),
  add column expires_at bigint;
create index tokens_run on tokens (run_id) where run_id is not null;

-- The run that uploaded a file, so one run never attaches or reads another run's uploads.
alter table files add column run_id uuid references task_runs (id);
