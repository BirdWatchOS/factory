-- "Mark unread" on a thread: the topic card counts its new replies ("2 new replies") only while
-- the person's mark there was moved back by Mark unread and replies after it are still unread
-- (src/lib/readState.ts setThreadRead, src/lib/reads.ts newRepliesOf). Opening a thread or
-- posting in it never sets it. Only a new column with a default, so the code deployed before it
-- keeps working.
alter table thread_reads add column marked_unread boolean not null default false;
