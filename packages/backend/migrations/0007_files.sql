-- Files (docs/plans/board/12-completeness.md#files-and-uploads). Bytes live in S3; a row per
-- upload here. Times are milliseconds. state: pending (form handed out), ready (checked and
-- copied to its final key), deleted (objects being or already removed; purged_at says when;
-- a null purged_at on a deleted row makes the purge job remove its objects again).
-- Only new tables and a new nullable column, so the code deployed before it keeps working.
create table files (
  id text primary key constraint files_id check (id ~ '^att_[a-z2-7]{16}$'),
  board_id uuid references boards (id) on delete cascade,      -- null for profile photos
  purpose text not null check (purpose in ('attachment', 'avatar', 'emoji', 'export')),
  key text not null unique,                                     -- the final key
  name text not null,
  declared_type text not null,
  type text,                                                    -- the checked type, set at finish
  size bigint not null,
  etag text,                                                    -- the final copy's; pending: a finish's claim
  width integer,
  height integer,
  duration_ms integer,                                          -- video and audio, from the browser
  animated boolean not null default false,
  has_alpha boolean not null default false,
  text_lines smallint,                                          -- lines in the first 64 KB, at most 12
  placeholder text,                                             -- ThumbHash, base64
  preview_key text,
  preview_state text not null default 'none'
    check (preview_state in ('none', 'pending', 'ready', 'failed')),
  preview_attempts integer not null default 0,
  preview_tried_at bigint,
  state text not null check (state in ('pending', 'ready', 'deleted')),
  scan text not null default 'off' check (scan in ('off', 'pending', 'clean', 'threat', 'failed')),
  uploaded_by text not null,                                    -- the actor
  principal text not null,                                      -- the actor's principal
  client_key text,                                              -- the upload start's idempotency key
  request_hash text,
  form_expires_at bigint,                                       -- the latest upload form's end
  created_at bigint not null,
  ready_at bigint,
  deleted_at bigint,
  purged_at bigint,
  check ((board_id is null) = (purpose in ('avatar', 'emoji', 'export')))
);
create unique index files_client_key on files (principal, client_key) where client_key is not null;
create index files_state_created on files (state, created_at);
create index files_principal_created on files (principal, created_at);
create index files_live_forms on files (principal, form_expires_at) where state = 'pending';
create index files_purge on files (deleted_at) where state = 'deleted' and purged_at is null;
create index files_preview_retry on files (preview_tried_at)
  where preview_state in ('pending', 'failed');
create index files_board on files (board_id) where board_id is not null;
-- Name filter of the Files list now, name search later (src/lib/search.ts style expression).
create index files_search_name on files
  using gin (to_tsvector('simple', regexp_replace(name, '[[:punct:]]+', ' ', 'g')));

-- One row per attachment. channel, root and shared_by copy the message's, so the Files list and
-- the task's Attachments page straight from this table. A message never changes channel.
create table message_files (
  board_id uuid not null references boards (id) on delete cascade,
  n bigint not null,
  file_id text not null references files (id),
  position smallint not null check (position between 0 and 9),
  channel text not null,
  root bigint not null,                                         -- re ?? n
  shared_by text not null,                                      -- the message's author actor
  created_at bigint not null,
  primary key (board_id, n, position),                          -- also serves has:file later
  unique (board_id, n, file_id)
);
create index message_files_file on message_files (file_id);
create index message_files_board on message_files (board_id, created_at desc, n desc);
create index message_files_channel on message_files (board_id, channel, created_at desc, n desc);
create index message_files_root on message_files (board_id, root, created_at desc, n desc);

alter table people add column avatar_file text references files (id);
