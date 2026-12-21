-- The Tasks page lists Done and Canceled newest finished first: the status_changed sort
-- (src/lib/reads.ts SORTS), which each status group asks for on its own. This index serves that
-- order within one status, as tasks_board_status_updated (0008) serves the Updated sort, so a
-- group's first page reads 50 rows from the index instead of sorting every finished task.
-- Only a new index, so the code deployed before it keeps working.
create index tasks_board_status_changed
  on tasks (board_id, status, (coalesce(status_changed_at, created_at)) desc, n desc);
