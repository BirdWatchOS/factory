-- 0012_drop_task_claims.sql: the old claim columns go, a day after the build that stopped using
-- them was promoted (0008_task_status.sql). No code reads or writes state, epoch, claim, hold,
-- result, reason or assignee_principal, and every build since 0008 writes status itself, so the
-- trigger that kept status right for the older build's writes goes too. The build from before
-- 0008 no longer works against this database; every build since works with it.
-- Numbered 0012 though 0013 and 0014 ran first: the migration runner applies each file it has
-- not applied yet, in name order.

-- Claim token hashes the older build wrote while it still served leave the log, as in 0008. The
-- count goes to the build log. First, so the scan of the log runs before the table lock below,
-- which holds until the migration commits; nothing writes these hashes any more.
do $$
declare
  cleaned bigint;
begin
  update events set payload = payload - 'tokenSha256'
    where type = 'task.claimed' and payload ? 'tokenSha256';
  get diagnostics cleaned = row_count;
  raise notice '0012: % claim events cleaned', cleaned;
end $$;

-- The trigger also kept a task's assignee a person for the older build's writes. Every write since
-- 0008 checks that the assignee is a person (lib/tasks.ts assignableCheck); the check constraint
-- keeps it true at the table. It checks every row now, so a row that is not a person stops the
-- migration, and the deploy with it, before anything changes.
drop trigger tasks_status_from_state on tasks;
drop function tasks_status_from_state();

alter table tasks
  drop column state,
  drop column epoch,
  drop column claim,
  drop column hold,
  drop column result,
  drop column reason,
  drop column assignee_principal,
  add constraint tasks_assignee_person
    check (assignee is null or (assignee like 'user:%' and assignee not like '%+%'));
