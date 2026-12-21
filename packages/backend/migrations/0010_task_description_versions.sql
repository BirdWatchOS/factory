-- The task description's own revision and its version history (D153; docs/plans/board/04-tasks.md).
-- description_revision is raised only by a description save (src/lib/description.ts), so a
-- title edit or a file change never makes a description save conflict. Each version keeps the
-- text and the files it showed; a file stays while any version lists it (lib/files.ts
-- orphanedFilesSql). Times are milliseconds. Only a new column with a default and a new table,
-- so the code deployed before it keeps working.
alter table tasks add column description_revision integer not null default 0;

create table task_description_versions (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards (id) on delete cascade,
  task_n bigint not null,
  revision integer not null,                -- the description_revision this text became (or was based on)
  kind text not null check (kind in ('edit', 'restore', 'conflict_draft', 'created')),
  text text not null,
  files jsonb not null default '[]',        -- file ids this version shows; kept while listed
  author text not null,                     -- the actor
  editing_session text,                     -- the editor's session: squashing and one conflict draft
  started_at bigint not null,
  saved_at bigint not null,
  restored_from uuid
);
create index task_description_versions_task
  on task_description_versions (board_id, task_n, saved_at desc);
create index task_description_versions_files
  on task_description_versions using gin (files);

-- Each task's current description is its first version, with the files its root carries.
insert into task_description_versions
  (board_id, task_n, revision, kind, text, files, author, started_at, saved_at)
select m.board_id, m.n, 0, 'created', m.text,
  coalesce(
    (select jsonb_agg(mf.file_id order by mf.position) from message_files mf
     where mf.board_id = m.board_id and mf.n = m.n),
    '[]'::jsonb
  ),
  m.author ->> 'actor',
  coalesce(m.edited_at, m.created_at), coalesce(m.edited_at, m.created_at)
from messages m join tasks t on t.board_id = m.board_id and t.n = m.n
where m.re is null and not m.deleted;

do $$
declare
  copied bigint;
begin
  select count(*) into copied from task_description_versions;
  raise notice '0010: % task descriptions copied as their first version', copied;
end $$;
