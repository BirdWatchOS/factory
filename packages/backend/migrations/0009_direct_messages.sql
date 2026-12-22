-- Direct messages (D152, docs/plans/board/12-completeness.md#direct-messages): conversations
-- between people only. Each conversation is a hidden direct board of its own (boards.kind =
-- 'direct'), with one everyone channel `dm`, one hidden root and the messages as replies to it.
-- So it has its own lock, message numbers, event sequence and live channel, and no working board
-- changes when someone writes in it. Only new tables and a column with a default, so the code
-- deployed before it keeps working.
alter table boards
  add column kind text not null default 'board' check (kind in ('board', 'direct'));
-- A direct board's key is dm- and 10 lowercase base32 characters (lib/direct.ts).
alter table boards
  add constraint boards_direct_key check (kind = 'board' or key ~ '^dm-[a-z2-7]{10}$');

-- One row per conversation (a direct board): its members and its hidden root.
create table direct_conversations (
  board_id uuid primary key references boards (id) on delete cascade,
  member_key text not null unique,       -- the members' principals, sorted, joined by ','
  root bigint not null,                  -- the hidden root message's n
  created_by text not null,
  created_at bigint not null,
  last_message_at bigint not null
);

-- A member of a conversation: always a person. Members never change: adding people makes a new
-- conversation.
create table direct_members (
  board_id uuid not null references boards (id) on delete cascade,
  principal text not null,               -- user:<handle>; people only
  added_at bigint not null,
  closed_at bigint,                      -- hidden from this person's sidebar until a newer message
  muted boolean not null default false,  -- no count
  unread_from bigint,                    -- "Mark unread": unread from this message on
  primary key (board_id, principal)
);
create index direct_members_principal on direct_members (principal, board_id);
