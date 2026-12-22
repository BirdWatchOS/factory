type Search = Record<string, unknown>;

function messageNumber(value: number | string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = typeof value === "number" ? value : Number(String(value).replace(/^#/, ""));
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * A search updater that opens thread `thread` in the side panel, keeping the rest of the
 * page's search. `message` scrolls to any valid message, including the opening post. Use it
 * with a link such as <Link to="." search={threadSearch(12)}>.
 */
export function threadSearch(thread: number | string, message?: number | string) {
  const id = messageNumber(thread);
  const reply = messageNumber(message);
  return (prev: Search): Search => ({
    ...prev,
    task: undefined,
    thread: id,
    message: reply,
  });
}

/** Opens a task on the current page, optionally at any message (including its root). Clears the legacy thread alias. */
export function taskSearch(task: number | string, message?: number | string) {
  const id = messageNumber(task);
  const reply = messageNumber(message);
  return (prev: Search): Search => ({
    ...prev,
    task: id,
    thread: undefined,
    message: reply,
  });
}

/** A search updater that closes the side panel. */
export function closeThreadSearch(prev: Search): Search {
  return { ...prev, thread: undefined, task: undefined, message: undefined };
}

/**
 * A message's full address, for "Copy link": its channel (or the Tasks page) with the thread or
 * task open at the message. `origin` is the page's own origin.
 */
export function messageAddress(
  origin: string,
  board: string,
  message: { id: string; channel: string | null; re: string | null },
): string {
  const base = `${origin}/board/${encodeURIComponent(board)}`;
  const place =
    message.channel === null
      ? `${base}/tasks`
      : `${base}/c/${message.channel.split("/").map(encodeURIComponent).join("/")}`;
  const key = message.channel === null ? "task" : "thread";
  return message.re
    ? `${place}?${key}=${message.re}&message=${message.id}`
    : `${place}?${key}=${message.id}`;
}
