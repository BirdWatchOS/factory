import { authorDisplay } from "~/components/actor-name";

import type { TaskActions } from "./task-actions";

export function taskClaimNote(
  actions: Pick<TaskActions, "task" | "mine" | "claimedElsewhere">,
  names: ReadonlyMap<string, string>,
): string | null {
  const holder = actions.task?.claim?.actor;
  return holder && !actions.mine && !actions.claimedElsewhere
    ? `Only ${authorDisplay(holder, names).name} can complete or release it.`
    : null;
}

export function taskActionBarVisible(actions: Pick<TaskActions, "all" | "canAnswer">): boolean {
  return actions.all.some(
    (action) => !action.destructive && (action.id !== "answer" || !actions.canAnswer),
  );
}
