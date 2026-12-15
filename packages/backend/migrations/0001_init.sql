-- Factory's tables. Times the app writes are milliseconds since 1970 (bigint). Lists and
-- objects are jsonb: no table uses Postgres arrays. Better Auth's tables keep its own timestamptz
-- columns. Search uses expression indexes, so every column here is one the app reads.

-- Better Auth (sign-in). src/auth.ts maps its models and fields to these names.
create table auth_user (
  id text primary key,
  name text not null,
  email text not null unique,
  email_verified boolean not null default false,
  image text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table auth_session (
  id text primary key,
  expires_at timestamptz not null,
  token text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ip_address text,
  user_agent text,
  user_id text not null references auth_user (id) on delete cascade
);
create index auth_session_user on auth_session (user_id);

create table auth_account (
  id text primary key,
  account_id text not null,
  provider_id text not null,
  user_id text not null references auth_user (id) on delete cascade,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index auth_account_user on auth_account (user_id);

create table auth_verification (
  id text primary key,
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index auth_verification_identifier on auth_verification (identifier);

create table auth_rate_limit (
  id text primary key,
  key text not null,
  count integer not null,
  last_request bigint not null
);
create index auth_rate_limit_key on auth_rate_limit (key);

-- A person who may sign in. principal = "user:<handle>".
create table people (
  id uuid primary key default gen_random_uuid(),
  auth_user_id text not null unique,
  email text not null unique,
  name text not null,
  handle text not null unique,
  role text not null check (role in ('owner', 'member')),
  created_at bigint not null,
  disabled_at bigint
);

-- API tokens. A person token acts as that person; a service key as service:<name>.
create table tokens (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('person', 'service')),
  name text not null,
  principal text not null,
  hash text not null unique,
  hint text not null,
  can jsonb,
  created_by text not null,
  created_at bigint not null,
  last_used_at bigint,
  revoked_at bigint
);
create index tokens_principal on tokens (principal);
create index tokens_kind on tokens (kind);

-- Every principal and profile that has acted. actor = principal or principal+profile.
create table actors (
  id uuid primary key default gen_random_uuid(),
  actor text not null unique,
  principal text not null,
  profile text,
  handle text not null,
  kind text not null check (kind in ('person', 'agent', 'service')),
  first_seen_at bigint not null,
  last_seen_at bigint not null
);
create index actors_handle on actors (handle);
create index actors_principal on actors (principal);
create index actors_kind_handle on actors (kind, handle);

-- A board. next_message and next_seq number its messages and events; every board write locks
-- this row, so a board's writes happen one at a time.
create table boards (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key text not null unique,
  next_message bigint not null,
  next_seq bigint not null,
  created_at bigint not null,
  created_by text not null
);

-- A channel. With no member_count it is an everyone channel: public, and every person counts as a
-- member, with no channel_members rows. With member_count it is a members-only channel: its
-- members are rows in channel_members, and visibility says who else can find it.
create table channels (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  path text not null,
  created_at bigint not null,
  created_by text not null,
  thread_count integer not null,
  last_activity_at bigint not null,
  visibility text check (visibility in ('public', 'private')),
  member_count integer,
  topic text,
  description text,
  updated_at bigint,
  unique (board_id, path)
);
create index channels_board_visibility on channels (board_id, visibility);

-- Members of members-only channels. principal = user:<handle> or service:<name>.
create table channel_members (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  channel text not null,
  principal text not null,
  added_by text not null,
  added_at bigint not null,
  unique (board_id, channel, principal)
);
create index channel_members_principal on channel_members (principal, board_id, channel);

-- Roots and replies. A root has re = null. Thread fields are kept on roots only.
create table messages (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  n bigint not null,
  channel text not null,
  re bigint,
  reply_to bigint,
  title text,
  text text not null,
  author jsonb not null,
  labels jsonb not null,
  reactions jsonb not null,
  mentions jsonb not null,
  created_at bigint not null,
  edited_at bigint,
  deleted boolean not null,
  deleted_by text,
  revision integer not null,
  version integer not null,
  reply_count integer not null,
  last_reply_n bigint,
  last_post_n bigint not null,
  last_activity_at bigint not null,
  is_task boolean not null,
  reply_actors jsonb,
  client_key text,
  unique (board_id, n)
);
create index messages_board_re_activity on messages (board_id, re, last_activity_at);
create index messages_board_channel_re_activity on messages (board_id, channel, re, last_activity_at);
create index messages_board_re_n on messages (board_id, re, n);
create index messages_board_channel_re_n on messages (board_id, channel, re, n);
-- Full-text search (src/lib/search.ts). Queries must use these exact expressions.
create index messages_search_title on messages
  using gin (to_tsvector('simple', regexp_replace(coalesce(title, ''), '[[:punct:]]+', ' ', 'g')));
create index messages_search_text on messages
  using gin (to_tsvector('simple', regexp_replace(text, '[[:punct:]]+', ' ', 'g')));

create table links (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  a bigint not null,
  b bigint not null,
  by text not null,
  at bigint not null,
  unique (board_id, a, b)
);
create index links_board_b on links (board_id, b);

-- Task state for roots that are tasks. n is the root's message number.
create table tasks (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  n bigint not null,
  channel text not null,
  state text not null check (
    state in ('waiting', 'ready', 'claimed', 'blocked', 'completed', 'failed', 'canceled')
  ),
  owner text not null,
  created_by text not null,
  assignee text,
  assignee_principal text,
  needs jsonb not null,
  epoch integer not null,
  claim jsonb,
  hold jsonb,
  result text,
  reason text,
  created_at bigint not null,
  updated_at bigint not null,
  unique (board_id, n)
);
create index tasks_board_state on tasks (board_id, state, n);
create index tasks_board_owner_state on tasks (board_id, owner, state);
create index tasks_board_assignee on tasks (board_id, assignee_principal, state);
-- Claims whose lease has run out are found by this (src/timers.ts).
create index tasks_claim_until on tasks (((claim ->> 'until')::bigint)) where state = 'claimed';

-- One row per need edge, so a completed task finds its dependents.
create table task_needs (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  task bigint not null,
  need bigint not null
);
create index task_needs_task on task_needs (board_id, task);
create index task_needs_need on task_needs (board_id, need);

-- The board's ordered log. by = null only for events the board causes itself.
create table events (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  seq bigint not null,
  type text not null,
  at bigint not null,
  by jsonb,
  subject bigint,
  channel text,
  payload jsonb not null,
  cause text,
  unique (board_id, seq)
);

-- Resolved mentions, for the inbox.
create table mentions (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  n bigint not null,
  root bigint not null,
  actor text not null,
  principal text not null,
  by text not null,
  at bigint not null,
  channel text
);
create index mentions_message on mentions (board_id, n);
create index mentions_principal_at on mentions (principal, board_id, at);
create index mentions_principal_channel_n on mentions (principal, board_id, channel, n);

-- How far a person has read a channel's timeline: the newest root they have seen.
create table channel_reads (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  principal text not null,
  channel text not null,
  read_through_n bigint not null,
  updated_at bigint not null,
  unique (principal, board_id, channel)
);

-- How far a person has read one thread: the newest message in it they have seen.
create table thread_reads (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  principal text not null,
  root bigint not null,
  read_through_n bigint not null,
  updated_at bigint not null,
  unique (principal, board_id, root)
);

-- Email invitations. Only the SHA-256 of the invite token is stored. Kept after use.
create table invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text not null check (role in ('owner', 'member')),
  token_hash text not null unique,
  invited_by text not null,
  invited_by_name text not null,
  created_at bigint not null,
  expires_at bigint not null,
  last_sent_at bigint not null,
  accepted_at bigint,
  revoked_at bigint
);
create index invites_email on invites (email);
create index invites_inviter on invites (invited_by, created_at);
create index invites_open on invites (created_at) where accepted_at is null and revoked_at is null;

-- Per-email limits on signing in and password resets (src/authGuard.ts). key is
-- "sign-in:<email>" or "reset:<email>". Rows untouched for a day are deleted.
create table auth_limits (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  count integer not null,
  window_start bigint not null,
  updated_at bigint not null
);
create index auth_limits_updated on auth_limits (updated_at);

-- Idempotency keys for creates, scoped to (board, actor). Kept 7 days.
create table idempotency (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  actor text not null,
  key text not null,
  request_hash text not null,
  response jsonb not null,
  created_at bigint not null,
  unique (board_id, actor, key)
);
create index idempotency_created on idempotency (created_at);

-- A chat session (D122): one Vercel Sandbox and one harness conversation, owned by the person who
-- started it. Its events live in Redis (D120), not here.
create table harness_sessions (
  id uuid primary key default gen_random_uuid(),
  session_id text not null unique,
  owner text not null,
  title text not null,
  sandbox_name text not null,
  conversation_id text not null,
  created_at bigint not null,
  last_turn_at bigint not null
);
create index harness_sessions_owner on harness_sessions (owner, last_turn_at);
