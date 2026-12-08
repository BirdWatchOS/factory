import { type MessageView, splitBrief, titleOf } from "~/lib/board";

/** Prefer the root: it is also used in the open panel. Edits patch both cached titles. */
export function taskTitle(root: MessageView, summaryTitle?: string): string {
  return root.title?.trim() || summaryTitle?.trim() || titleOf(root.text) || `Task #${root.id}`;
}

/** New tasks keep the whole brief; old tasks used its first prose line as their title. */
export function taskHeading(root: MessageView): {
  title: string | null;
  brief: string;
  legacy: boolean;
} {
  if (root.title?.trim()) {
    return { title: root.title.trim(), brief: root.text.trim(), legacy: false };
  }
  const { title, description } = splitBrief(root.text);
  return { title, brief: description, legacy: true };
}
