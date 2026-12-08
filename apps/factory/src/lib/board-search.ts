export interface BoardSearch {
  /** The open thread or task, by message number. */
  thread?: number;
  /** The open task; thread remains an alias for old links. */
  task?: number;
  /** A reply to scroll to inside the open thread. */
  message?: number;
}

/** "12", "#12" and 12 are message 12; anything else is dropped. */
function messageNumber(value: unknown): number | undefined {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.replace(/^#/, ""))
        : Number.NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export function validateBoardSearch(search: Record<string, unknown>): BoardSearch {
  const out: BoardSearch = {};
  for (const key of ["task", "thread", "message"] as const) {
    const n = messageNumber(search[key]);
    if (n !== undefined) out[key] = n;
  }
  return out;
}
