/** Right-side context for an item; # alone is reserved for a channel path. */
export function itemMeta({
  id,
  channel,
  kind,
}: {
  id: string | number;
  channel?: string | null;
  kind: "task" | "thread";
}): string {
  if (kind === "task") return `Task #${id}`;
  return channel ? `Thread · #${channel}` : "Thread";
}
