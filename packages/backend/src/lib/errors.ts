// Board errors: { code, message, status }. The web app and the HTTP API both see the code.
// Codes follow the board plan (docs/plans/board).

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
  file_not_found: 404,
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
  upload_incomplete: 409,
  file_not_ready: 409,
  too_large: 413,
  unsupported_type: 415,
  rate_limited: 429,
  invite_not_found: 404,
  invite_used: 409,
  invite_expired: 410,
  invite_revoked: 410,
  upload_expired: 410,
  email_failed: 502,
  email_not_configured: 503,
  files_not_set_up: 503,
};

export interface BoardErrorData {
  code: string;
  message: string;
  status: number;
  /** Seconds to wait before trying again, on rate_limited (429) only. */
  retryAfter?: number;
}

/** An error with a code and a message written for people. */
export class BoardError extends Error {
  readonly data: BoardErrorData;
  constructor(data: BoardErrorData) {
    super(data.message);
    this.name = "BoardError";
    this.data = data;
  }
}

export function fail(code: keyof typeof STATUS | (string & {}), message: string): never {
  throw new BoardError({ code, message, status: STATUS[code] ?? 400 });
}

export function isBoardError(error: unknown): error is BoardError {
  return error instanceof BoardError;
}
