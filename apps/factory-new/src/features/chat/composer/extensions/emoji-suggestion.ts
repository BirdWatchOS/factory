// `:` emoji completion. The menu opens after two letters (":th"), and a finished ":thumbs_up:" or
// ":+1:" turns into the emoji as you type. Names load on the first `:` (emoji-names.ts).
import { Extension, InputRule } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { findSuggestionMatch, Suggestion } from "@tiptap/suggestion";

import { emojiIndexNow, loadEmojiIndex } from "../emoji-names";
import { suggestionRenderer, type TriggerStore } from "../use-trigger-state";
import { allowOutsideCode } from "./mention";

/** What can follow `:` in a name: letters, digits, _ + and -. */
const NAME = /^[a-z0-9_+-]{2,}$/i;

export interface EmojiPick {
  glyph: string;
}

export function createEmojiSuggestion(trigger: TriggerStore) {
  return Extension.create({
    name: "emojiSuggestion",
    priority: 200,
    addProseMirrorPlugins() {
      return [
        Suggestion<unknown, EmojiPick>({
          editor: this.editor,
          char: ":",
          pluginKey: new PluginKey("composerEmoji"),
          allowedPrefixes: [" ", "(", "\u00a0"],
          // Only a real name opens the menu, so "time: 10" and ":)" do not.
          findSuggestionMatch: (config) => {
            const match = findSuggestionMatch(config);
            return match && NAME.test(match.query) ? match : null;
          },
          items: () => [],
          allow: allowOutsideCode,
          command: ({ editor, range, props }) => {
            editor
              .chain()
              .focus()
              .command(({ tr }) => {
                const after = tr.doc.textBetween(
                  range.to,
                  Math.min(range.to + 1, tr.doc.content.size),
                );
                tr.insertText(
                  after === " " ? props.glyph : `${props.glyph} `,
                  range.from,
                  range.to,
                );
                return true;
              })
              .run();
          },
          render: suggestionRenderer(trigger, "emoji", () => void loadEmojiIndex()),
        }),
      ];
    },
    addInputRules() {
      return [
        new InputRule({
          find: /(?:^|\s)(:([a-z0-9_+-]{1,60}):)$/i,
          handler: ({ state, range, match }) => {
            const whole = match[0];
            const shortcode = match[1];
            const name = match[2];
            if (!shortcode || !name) return null;
            const glyph = emojiIndexNow()?.glyphFor(name.toLowerCase()) ?? null;
            if (!glyph) return null;
            const start = range.from + whole.lastIndexOf(shortcode);
            state.tr.insertText(glyph, start, range.to);
          },
        }),
      ];
    },
  });
}
