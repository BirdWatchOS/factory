-- The audit log (docs/plans/board/05-identity-access.md#audit-log): security and admin actions,
-- with who did them, from where and when. Rows are only added, never changed. lib/audit.ts writes
-- each one in the same transaction as the change it records; Better Auth's own sign-in and
-- password writes are recorded right after them. The daily job deletes rows older than 365 days
-- (src/audit.ts).
-- actor: user:<handle>, user:<handle>+<profile>, service:<name>, system or anonymous.
-- target: user:<handle>, invite:<id>, token:<id>, channel:<board key>/<path>, machine:<id> or
-- board:<key>.
create table audit_log (
  id uuid primary key default gen_random_uuid(),
  at bigint not null,
  actor text not null,
  action text not null constraint audit_log_action check (action ~ '^[a-z_]+\.[a-z_]+$'),
  target text,
  ip text,
  user_agent text,
  details jsonb not null default '{}'::jsonb
);
-- Oldest first for the daily cleanup; newest first for the page that lists it later.
create index audit_log_at on audit_log (at, id);
