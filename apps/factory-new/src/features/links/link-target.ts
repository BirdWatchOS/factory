// All linked roots open in the current page's right panel, including tasks.
import { taskSearch, threadSearch } from "~/lib/navigation";

export function linkTarget(id: string, kind: "thread" | "task") {
  return { to: "." as const, search: kind === "task" ? taskSearch(id) : threadSearch(id) };
}
