// Board errors: { code, message, status }, carried in a ConvexError so the viewer and the
// HTTP API both see the code. Codes follow the board plan (docs/plans/board).
import { ConvexError } from "convex/values";

const STATUS: Record<string, number> = {
  invalid_request: 400,
  invalid_cursor: 400,
  invalid_needs: 400,
  reserved_label: 400,
  message_deleted: 400,
  unauthorized: 401,
  forbidden: 403,
  task_not_owned: 403,
  not_found: 404,
  board_not_found: 404,
  channel_not_found: 404,
  message_not_found: 404,
  not_a_task: 404,
  newer_message: 409,
  revision_conflict: 409,
  label_conflict: 409,
  duplicate_id: 409,
  already_a_task: 409,
  task_waiting: 409,
  task_blocked: 409,
  task_claimed: 409,
  task_assigned: 409,
  task_finished: 409,
  task_needed: 409,
  claim_lost: 409,
  conflict: 409,
  last_member: 409,
  too_large: 413,
  rate_limited: 429,
  invite_not_found: 404,
  invite_used: 409,
  invite_expired: 410,
  invite_revoked: 410,
  email_failed: 502,
  email_not_configured: 503,
  cloud_error: 502,
  server_unreachable: 502,
  server_failed: 502,
  not_configured: 503,
};

export type BoardErrorData = {
  code: string;
  message: string;
  status: number;
};

export function fail(code: keyof typeof STATUS | (string & {}), message: string): never {
  throw new ConvexError<BoardErrorData>({ code, message, status: STATUS[code] ?? 400 });
}

export function isBoardError(error: unknown): error is ConvexError<BoardErrorData> {
  return (
    error instanceof ConvexError &&
    typeof error.data === "object" &&
    error.data !== null &&
    typeof (error.data as BoardErrorData).code === "string"
  );
}
