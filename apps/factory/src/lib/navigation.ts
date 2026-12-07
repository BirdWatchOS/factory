import { useNavigate } from "@tanstack/react-router";

type Search = Record<string, unknown>;

function messageNumber(value: number | string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = typeof value === "number" ? value : Number(String(value).replace(/^#/, ""));
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * A search updater that opens thread `thread` in the side panel, keeping the rest of the
 * page's search. `message` scrolls to a reply inside it. For Links, so hover preloads the
 * thread: <Link to="." search={threadSearch(12)}>.
 */
export function threadSearch(thread: number | string, message?: number | string) {
  const id = messageNumber(thread);
  const reply = messageNumber(message);
  return (prev: Search): Search => ({
    ...prev,
    thread: id,
    message: reply !== undefined && reply !== id ? reply : undefined,
  });
}

/** A search updater that closes the side panel. */
export function closeThreadSearch(prev: Search): Search {
  return { ...prev, thread: undefined, message: undefined };
}

/** Opens a thread in the side panel, keeping the current page. */
export function useOpenThread() {
  const navigate = useNavigate();
  return (thread: string, message?: string) =>
    void navigate({ to: ".", search: threadSearch(thread, message) });
}
