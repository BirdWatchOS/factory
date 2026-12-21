-- 0008_task_status.sql: tasks get Linear's statuses and a person as assignee; claims stop
-- (D149), and a priority (D157). Additive: the old columns stay until 0012 for the build still
-- serving during deploy. Written for every case: nobody counted production's tasks (D160).
-- The new code never reads or writes state, epoch, claim, hold, result, reason or
-- assignee_principal, so each has a default or allows null and new inserts leave them out.
-- Its counts go to the build log as notices (the migration runner prints them), and three guards
-- at the end roll the whole migration back when the conversion is not right.
-- Rolling production back to the old build after the new one is promoted is not supported until
-- 0012: the new build never writes state, so the old build would read stale states. Roll forward.

-- The old build serves while this runs. Each of its writes locks its board row first (lockBoard),
-- so these locks make every old write wait until this migration commits: none can take an event
-- number, or change or create a task, between the reads and writes below. Reads go on.
lock table boards in exclusive mode;
lock table tasks in access exclusive mode;

alter table tasks
  add column status text not null default 'todo'
    check (status in ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled')),
  add column priority smallint not null default 0 check (priority between 0 and 4),
  add column status_changed_at bigint,
  add column completed_at bigint,
  add column canceled_at bigint;
alter table tasks alter column state drop not null;
alter table tasks alter column epoch set default 0;
-- owner, created_by and needs stay not null: the new code still writes them.

-- A task's history (its task events, newest first) and the inbox's "moved since you read it".
-- Made first, so the conversion's look at each blocked task's events uses it.
create index events_board_subject on events (board_id, subject, seq desc) where subject is not null;

-- A claim is live only when its `until` is a number in the future. A missing, empty or
-- non-number `until` counts as expired, so the cast never fails.
-- A hold is the claimant's (the task was being worked on) when the task's last lifecycle event
-- before its latest task.blocked was task.claimed or task.renewed, and the latest task.claimed
-- before it names the hold's author. The old build let only the live claimant hold a claimed
-- task; an owner's hold needed no live claim, and an edited brief's hold is the editor's. An
-- approval hold is In Review whoever placed it. With no such events, a hold counts as parked.
create temporary table task_conversion as
select
  t.id, t.board_id, t.n, t.channel, t.state, t.claim, t.hold, t.reason,
  t.assignee as old_assignee,
  t.updated_at,
  l.claim_live,
  case
    when t.state = 'completed' then 'done'
    when t.state = 'canceled' then 'canceled'
    when t.state = 'claimed' and l.claim_live then 'in_progress'
    when t.state = 'blocked' and t.hold ->> 'kind' = 'awaiting_approval' then 'in_review'
    when t.state = 'blocked' and h.claimant_hold then 'in_progress'
    else 'todo'
  end as status,
  coalesce(
    case when t.assignee_principal like 'user:%' then t.assignee_principal end,
    case when t.state = 'claimed' and l.claim_live
      and t.claim ->> 'principal' like 'user:%'
      then t.claim ->> 'principal' end,
    case when t.state = 'blocked'
      and (t.hold ->> 'kind' = 'awaiting_approval' or h.claimant_hold)
      and t.hold ->> 'by' like 'user:%'
      then split_part(t.hold ->> 'by', '+', 1) end
  ) as assignee
from tasks t
cross join lateral (
  select coalesce(
    case when t.claim ->> 'until' ~ '^-?[0-9]+(\.[0-9]+)?$'
      then (t.claim ->> 'until')::numeric end
      > extract(epoch from now()) * 1000,
    false) as claim_live
) l
left join lateral (
  select e.seq from events e
  where t.state = 'blocked' and e.board_id = t.board_id and e.subject = t.n
    and e.type = 'task.blocked'
  order by e.seq desc limit 1
) blk on true
left join lateral (
  select e.type from events e
  where e.board_id = t.board_id and e.subject = t.n and e.seq < blk.seq
    and e.type in ('task.created', 'task.ready', 'task.claimed', 'task.renewed', 'task.expired',
      'task.released', 'task.completed', 'task.failed', 'task.blocked', 'task.unblocked',
      'task.reopened', 'task.canceled')
  order by e.seq desc limit 1
) prev on true
left join lateral (
  select coalesce(e.payload ->> 'actor', e.by ->> 'actor') as actor from events e
  where e.board_id = t.board_id and e.subject = t.n and e.seq < blk.seq
    and e.type = 'task.claimed'
  order by e.seq desc limit 1
) clm on true
cross join lateral (
  select coalesce(
    t.hold ->> 'kind' is distinct from 'edited'
      and t.hold ->> 'kind' is distinct from 'awaiting_approval'
      and prev.type in ('task.claimed', 'task.renewed')
      and clm.actor = t.hold ->> 'by',
    false) as claimant_hold
) h;

update tasks t set
  status = c.status,
  assignee = c.assignee,
  assignee_principal = c.assignee,
  status_changed_at = c.updated_at,
  completed_at = case when c.status = 'done' then c.updated_at end,
  canceled_at = case when c.status = 'canceled' then c.updated_at end
from task_conversion c where c.id = t.id;

-- One history event per task that was not completed or canceled, numbered from the board's
-- next_seq, saying what it was.
with numbered as (
  select c.*, row_number() over (partition by c.board_id order by c.n) as rn
  from task_conversion c
  where c.state is null or c.state not in ('completed', 'canceled')
)
insert into events (board_id, seq, type, at, by, subject, channel, payload, cause)
select x.board_id, b.next_seq + x.rn - 1, 'task.status_changed',
  (extract(epoch from now()) * 1000)::bigint, null, x.n, x.channel,
  jsonb_build_object('from', null, 'to', x.status, 'was', jsonb_build_object(
    'state', x.state, 'hold', x.hold, 'reason', x.reason, 'assignee', x.old_assignee)),
  'converted'
from numbered x join boards b on b.id = x.board_id;

update boards b set next_seq = b.next_seq + x.cnt
from (select board_id, count(*) as cnt from task_conversion
      where state is null or state not in ('completed', 'canceled')
      group by board_id) x
where x.board_id = b.id;

update messages m set version = e.seq
from events e
where e.type = 'task.status_changed' and e.cause = 'converted'
  and m.board_id = e.board_id and m.n = e.subject and m.version < e.seq;

-- Claim token hashes leave the log; the count goes to the build log. Stored create answers stay:
-- a replay answers the tasks as they are now (lib/ops.ts once), so a retried create never makes
-- a second task. Claims the old build makes before promotion are cleaned again by 0012, and
-- reads strip the hash until then (lib/reads.ts publicEvent).
do $$
declare
  cleaned bigint;
begin
  update events set payload = payload - 'tokenSha256'
    where type = 'task.claimed' and payload ? 'tokenSha256';
  get diagnostics cleaned = row_count;
  raise notice '0008: % claim events cleaned', cleaned;
end $$;

-- While the old build still serves, its writes to state keep status and assignee right, with the
-- conversion's rules: only the claimant's own hold of a claimed task keeps it In Progress, and a
-- change of status sets its times as the new build does. The new build never writes state, so
-- the status part fires only for the old build. Dropped in 0012.
create function tasks_status_from_state() returns trigger language plpgsql as $$
declare
  next_status text;
begin
  if new.state is not null and (tg_op = 'INSERT' or new.state is distinct from old.state) then
    next_status := case
      when new.state = 'completed' then 'done'
      when new.state = 'canceled' then 'canceled'
      when new.state = 'claimed' then 'in_progress'
      when new.state = 'blocked' and new.hold ->> 'kind' = 'awaiting_approval' then 'in_review'
      when new.state = 'blocked' and tg_op = 'UPDATE' and old.state = 'claimed'
        and new.hold ->> 'kind' is distinct from 'edited'
        and new.hold ->> 'by' = old.claim ->> 'actor' then 'in_progress'
      else 'todo' end;
    if tg_op = 'INSERT' or next_status is distinct from old.status then
      new.status := next_status;
      new.status_changed_at := new.updated_at;
      new.completed_at := case when next_status = 'done' then new.updated_at end;
      new.canceled_at := case when next_status = 'canceled' then new.updated_at end;
    end if;
  end if;
  if new.assignee like 'user:%+%' then new.assignee := split_part(new.assignee, '+', 1);
  elsif new.assignee is not null and new.assignee not like 'user:%' then new.assignee := null;
  end if;
  return new;
end $$;
create trigger tasks_status_from_state before insert or update on tasks
  for each row execute function tasks_status_from_state();

create index tasks_board_status on tasks (board_id, status, n);
create index tasks_board_assignee_status on tasks (board_id, assignee, status);
create index tasks_board_status_updated on tasks (board_id, status, updated_at desc, n);
create index tasks_board_priority on tasks (board_id, priority, status, updated_at desc, n);

-- Its own counts, in the build log (the migration runner prints notices), then the guards.
do $$
declare
  r record;
  open_tasks bigint;
  converted bigint;
begin
  for r in
    select coalesce(c.state, '(none)') as state,
      case when c.state = 'claimed' then
        case when c.claim_live then 'live' else 'lapsed' end end as claim,
      c.hold ->> 'kind' as hold, c.status, count(*) as n
    from task_conversion c group by 1, 2, 3, 4 order by 1, 2, 3, 4
  loop
    raise notice '0008: state % claim % hold % -> %: % tasks',
      r.state, coalesce(r.claim, '-'), coalesce(r.hold, '-'), r.status, r.n;
  end loop;
  select count(*) into open_tasks from task_conversion
    where state is null or state not in ('completed', 'canceled');
  select count(*) into converted from events
    where type = 'task.status_changed' and cause = 'converted';
  raise notice '0008: % converted events for % open tasks', converted, open_tasks;
  if converted <> open_tasks then
    raise exception '0008: % converted events, expected %', converted, open_tasks;
  end if;
  if exists (select 1 from tasks where assignee is not null
             and (assignee not like 'user:%' or assignee like '%+%')) then
    raise exception '0008: a task assignee is not a person';
  end if;
  if exists (select 1 from boards b where b.next_seq <=
             (select coalesce(max(e.seq), 0) from events e where e.board_id = b.id)) then
    raise exception '0008: a board''s next_seq is not above its events';
  end if;
end $$;
drop table task_conversion;
