// @mentions as chips. A chip is stored as "@[actor]" (for example "@[user:toan+claude]"), the
// form the server's mention parser reads (packages/backend/convex/lib/content.ts), and stored
// mentions turn back into chips when a message is edited. Backspace removes a chip whole.
import { type JSONContent } from "@tiptap/core";
import Mention from "@tiptap/extension-mention";
import type { EditorState } from "@tiptap/pm/state";
import { PluginKey } from "@tiptap/pm/state";
import type { Range } from "@tiptap/core";

import { actorParts } from "~/lib/board";

import { suggestionRenderer, type TriggerStore } from "../use-trigger-state";

/** A stored mention at the start of `src`: "@[" + an actor of 1-120 non-space characters + "]". */
const STORED_MENTION = /^@\[([^\]\s]{1,120})\]/;

export const MENTION_TOKEN = "factoryMention";

export interface MentionPick {
  id: string;
  label: string;
}

function chipLabel(attrs: Record<string, unknown> | undefined): string {
  const label = attrs?.label;
  if (typeof label === "string" && label !== "") return label;
  const id = attrs?.id;
  return typeof id === "string" ? actorParts(id).name : "";
}

/** Whether a trigger may open here: where a chip fits, and not in inline code. */
export function allowOutsideCode({ state, range }: { state: EditorState; range: Range }): boolean {
  const $from = state.doc.resolve(range.from);
  const mention = state.schema.nodes.mention;
  if (mention && !$from.parent.type.contentMatch.matchType(mention)) return false;
  if ($from.parent.type.spec.code) return false;
  const code = state.schema.marks.code;
  return !(code && state.doc.rangeHasMark(range.from, Math.max(range.to, range.from + 1), code));
}

export function createMention(trigger: TriggerStore) {
  return Mention.extend({
    // Before the submit keys and lists, so an open menu gets Enter, Tab and the arrows first.
    priority: 200,
    markdownTokenName: MENTION_TOKEN,
    markdownTokenizer: {
      name: MENTION_TOKEN,
      level: "inline",
      start: (src: string) => src.indexOf("@["),
      tokenize: (src: string) => {
        const match = STORED_MENTION.exec(src);
        if (!match) return undefined;
        return { type: MENTION_TOKEN, raw: match[0], actor: match[1] };
      },
    },
    parseMarkdown: (token): JSONContent => {
      const actor = String(token.actor ?? "");
      return { type: "mention", attrs: { id: actor, label: actorParts(actor).name } };
    },
    renderMarkdown: (node: JSONContent) => {
      const id = node.attrs?.id;
      return typeof id === "string" && id !== "" ? `@[${id}]` : "";
    },
  }).configure({
    HTMLAttributes: { class: "composer-mention" },
    deleteTriggerWithBackspace: true,
    renderText: ({ node }) => `@${chipLabel(node.attrs)}`,
    renderHTML: ({ options, node }) => [
      "span",
      options.HTMLAttributes,
      `@${chipLabel(node.attrs)}`,
    ],
    suggestion: {
      char: "@",
      pluginKey: new PluginKey("composerMention"),
      allowedPrefixes: [" ", "(", "\u00a0"],
      items: () => [],
      allow: allowOutsideCode,
      render: suggestionRenderer(trigger, "mention"),
    },
  });
}
