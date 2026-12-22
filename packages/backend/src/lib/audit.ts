// The audit log (docs/plans/board/05-identity-access.md#audit-log): security and admin actions,
// with who did them, from where and when, in the audit_log table (migrations/0006_audit_log.sql).
// audit() is the only writer. A mutation calls it after its change, and only when something
// changed, so the row commits or rolls back with that change. A row never holds a token, a
// token's hash, a password, an invite link or message text.
import type { Db } from "../db/sql";
import type { RequestInfo } from "./request";

/** Every action the log records. */
export type AuditAction =
  | "person.role_changed"
  | "person.renamed"
  | "person.disabled"
  | "person.restored"
  | "invite.sent"
  | "invite.resent"
  | "invite.send_failed"
  | "invite.revoked"
  | "invite.accepted"
  | "token.created"
  | "token.revoked"
  | "channel.created"
  | "channel.visibility_changed"
  | "channel.limited_to_members"
  | "channel.members_added"
  | "channel.member_removed"
  | "channel.left"
  | "machine.created"
  | "machine.deleted"
  | "board.created"
  | "task.description_version_deleted"
  | "auth.signed_in"
  | "auth.sign_in_failed"
  | "auth.password_changed"
  | "auth.password_reset_requested"
  | "auth.password_reset";

/**
 * Where a row comes from: the mutation's database, the request it serves (null when none, such
 * as a job or a test), and for the HTTP API the token that called it.
 */
export interface AuditCtx {
  db: Db;
  request: RequestInfo | null;
  tokenId?: string;
}

export interface AuditEntryInput {
  /** user:<handle>, user:<handle>+<profile>, service:<name>, system or anonymous. */
  actor: string;
  action: AuditAction;
  /**
   * user:<handle>, invite:<id>, token:<id>, channel:<board key>/<path>, machine:<id>, board:<key>,
   * task:<board key>/<n>.
   */
  target: string | null;
  details?: Record<string, unknown>;
}

/** Adds one row to the audit log, in the caller's transaction. */
export async function audit(ctx: AuditCtx, entry: AuditEntryInput): Promise<void> {
  await ctx.db.insert("audit_log", {
    at: Date.now(),
    actor: entry.actor,
    action: entry.action,
    target: entry.target,
    ip: ctx.request?.ip ?? null,
    userAgent: ctx.request?.userAgent ?? null,
    details: { ...entry.details, ...(ctx.tokenId ? { tokenId: ctx.tokenId } : {}) },
  });
}
