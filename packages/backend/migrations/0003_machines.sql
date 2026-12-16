-- Machines (D131, D132, D136): a real computer that runs its owner's sessions, many at once. A
-- person with role owner adds one for a person; only that person's sessions run on it, and each
-- person has at most one live machine. The machine provider is Google Cloud only in v1. A
-- machine's secret is derived from MACHINE_ROOT_SECRET, never stored, and its power state,
-- heartbeat and subscription login are read live from the machine provider and Redis.
--
-- Each session also records its host (a sandbox or a machine), its harness, model provider, model
-- and auth method, fixed when the session starts. Existing sessions become sandbox sessions of
-- Claude Code with the API key auth method and the harness's default model. A sandbox only uses
-- the API key auth method (D131), and the composite foreign key refuses a session on another
-- person's machine (D136).
create table machines (
  id uuid primary key default gen_random_uuid(),
  machine_id text not null unique,   -- lowercase UUID made by the server; names the machine's Redis keys
  owner text not null,               -- the owning person's principal (user:<handle>); only their sessions run on it
  name text not null,                -- the owner's label, 1 to 60 characters
  machine_provider text not null
    constraint machines_machine_provider check (machine_provider in ('google-cloud')),
  instance text not null unique,     -- Compute Engine name: <MACHINE_NAME_PREFIX><machine_id>
  zone text not null,                -- us-central1-a
  secret_version integer not null default 1,  -- which derived machine secret is current
  enrolled_at bigint,                -- first signed heartbeat seen; the bootstrap metadata was removed then
  created_by text not null,
  created_at bigint not null,
  deleted_at bigint,                 -- soft delete: old chats keep their foreign key and say so
  constraint machines_machine_owner unique (machine_id, owner)
);
create unique index machines_one_live_per_owner on machines (owner) where deleted_at is null;

alter table harness_sessions
  alter column sandbox_name drop not null,
  add column host text not null default 'sandbox'
    constraint harness_sessions_host_kind check (host in ('sandbox', 'machine')),
  add column machine_id text,
  add column harness text not null default 'claude-code'
    constraint harness_sessions_harness check (harness in ('claude-code')),
  add column model_provider text not null default 'anthropic'
    constraint harness_sessions_model_provider check (model_provider in ('anthropic')),
  add column model text,             -- an alias the harness accepts, such as 'opus'; null = the harness's default
  add column auth_method text not null default 'api_key'
    constraint harness_sessions_auth_method check (auth_method in ('api_key', 'subscription')),
  add constraint harness_sessions_machine_owner
    foreign key (machine_id, owner) references machines (machine_id, owner),
  add constraint harness_sessions_host_fields check (
    (host = 'sandbox' and sandbox_name is not null and machine_id is null and auth_method = 'api_key')
    or (host = 'machine' and sandbox_name is null and machine_id is not null));
create index harness_sessions_machine on harness_sessions (machine_id) where machine_id is not null;
