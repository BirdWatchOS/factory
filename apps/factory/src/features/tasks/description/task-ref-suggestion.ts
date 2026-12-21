// "#" in a task description opens a picker of the board's open tasks (D153); picking one types
// "#12 ", the plain reference every message understands (a link when it shows). Drawn by the
// description editor with the composer's menu list.
import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion } from "@tiptap/suggestion";

import { allowOutsideCode } from "~/features/chat/composer/extensions/mention";
import { suggestionRenderer, type TriggerStore } from "~/features/chat/composer/use-trigger-state";

export interface TaskPick {
  n: number;
}

/** The text a picked task leaves: "#12 ". */
export function taskReferenceText(n: number): string {
  return `#${n} `;
}

/** The tasks a "#query" finds: by number prefix, or by words of the title, best first. */
export function filterTasks<T extends { n: number; title: string }>(
  tasks: readonly T[],
  query: string,
  limit = 8,
): T[] {
  const q = query.trim().toLowerCase();
  if (q === "") return tasks.slice(0, limit);
  const byNumber = /^\d+$/.test(q);
  const scored: Array<{ task: T; score: number }> = [];
  for (const task of tasks) {
    const title = task.title.toLowerCase();
    let score = -1;
    if (byNumber && String(task.n) === q) score = 0;
    else if (byNumber && String(task.n).startsWith(q)) score = 1;
    else if (title.startsWith(q)) score = 2;
    else if (title.split(/\s+/).some((word) => word.startsWith(q))) score = 3;
    else if (title.includes(q)) score = 4;
    if (score >= 0) scored.push({ task, score });
  }
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ task }) => task);
}

export function createTaskReference(trigger: TriggerStore) {
  return Extension.create({
    name: "descriptionTaskReference",
    priority: 200,
    addProseMirrorPlugins() {
      return [
        Suggestion<unknown, TaskPick>({
          editor: this.editor,
          char: "#",
          pluginKey: new PluginKey("descriptionTaskReference"),
          allowedPrefixes: [" ", "\u00a0", "("],
          // Not at the start of a line, where "# " is a heading shortcut.
          allow: (props) => {
            if (!allowOutsideCode(props)) return false;
            const $from = props.state.doc.resolve(props.range.from);
            return $from.parentOffset > 0;
          },
          items: () => [],
          command: ({ editor, range, props }) => {
            editor.chain().focus().insertContentAt(range, taskReferenceText(props.n)).run();
          },
          render: suggestionRenderer(trigger, "task"),
        }),
      ];
    },
  });
}
