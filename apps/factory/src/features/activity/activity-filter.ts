import type { TaskState } from "~/lib/board";
import type { ActivityStory } from "./group-events";

export type ActivityFilter = "blocked" | "failed";
export const ACTIVITY_FILTER_LABELS: Record<ActivityFilter, string> = {
  blocked: "Needs attention",
  failed: "Failed",
};

/** Match the current task state, even when the story describes an older state. */
export function filterActivityStories(
  stories: readonly ActivityStory[],
  filter: ActivityFilter | undefined,
  tasks: readonly { root: { id: string; task?: { state: TaskState } | null } }[],
): readonly ActivityStory[] {
  if (!filter) return stories;
  const matching = new Set(
    tasks.filter(({ root }) => root.task?.state === filter).map(({ root }) => root.id),
  );
  return stories.filter((story) => story.thread !== null && matching.has(story.thread));
}
