// Highlighted code in the description editor, as the read-only view shows it (D153): each code
// block's text goes through the same highlighter the read-only view's Streamdown uses
// (packages/ui markdown-code.ts, Shiki with GitHub's light and dark themes), and each token gets
// the same classes and colour variables Streamdown puts on its token spans. So the code keeps its
// colours when the editor takes over, and while someone types the colours follow. The highlighter
// keeps what it has highlighted, so text the read-only view showed is highlighted in the editor's
// first frame; new text is highlighted once the highlighter answers, with the old colours moved
// along with the text until then.
// Ours, written for Factory.
import { lazyCodeHighlighter } from "@birdwatch/factory-ui/src/components/markdown-code";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

type HighlightOptions = Parameters<typeof lazyCodeHighlighter.highlight>[0];
type HighlightResult = NonNullable<ReturnType<typeof lazyCodeHighlighter.highlight>>;
type HighlightToken = HighlightResult["tokens"][number][number];

const highlightKey = new PluginKey<DecorationSet>("descriptionCodeHighlight");

/** The classes Streamdown 2.8.1 puts on a token's span (its code block body). */
const TOKEN_CLASS =
  "text-[var(--sdm-c,inherit)] dark:text-[var(--shiki-dark,var(--sdm-c,inherit))]";
const TOKEN_BACKGROUND_CLASS = "bg-[var(--sdm-tbg)] dark:bg-[var(--shiki-dark-bg,var(--sdm-tbg))]";

/** How many highlighted texts the editor keeps; typing makes a new one on every pause. */
const KEPT = 64;

/** The code Streamdown highlights: the block's text without its trailing newlines. */
export function highlightedCode(text: string): string {
  return text.replace(/\n+$/, "");
}

/** A token's span attributes, as Streamdown draws them: its colours as CSS variables. */
export function tokenAttributes(token: HighlightToken): { class: string; style: string } | null {
  const style: Record<string, string> = {};
  let background = Boolean(token.bgColor);
  if (token.color) style["--sdm-c"] = token.color;
  if (token.bgColor) style["--sdm-tbg"] = token.bgColor;
  for (const [name, value] of Object.entries(token.htmlStyle ?? {})) {
    if (name === "color") style["--sdm-c"] = value;
    else if (name === "background-color") {
      style["--sdm-tbg"] = value;
      background = true;
    } else style[name] = value;
  }
  const entries = Object.entries(style);
  if (entries.length === 0) return null;
  return {
    class: background ? `${TOKEN_CLASS} ${TOKEN_BACKGROUND_CLASS}` : TOKEN_CLASS,
    style: entries.map(([name, value]) => `${name}: ${value}`).join("; "),
  };
}

/**
 * Where each token of `result` sits in `code`, from `start` (the position of the code's first
 * character): its range and attributes. A line whose tokens do not spell it is left plain.
 */
export function tokenRanges(
  code: string,
  result: HighlightResult,
  start: number,
): { from: number; to: number; attrs: { class: string; style: string } }[] {
  const ranges: { from: number; to: number; attrs: { class: string; style: string } }[] = [];
  const lines = code.split("\n");
  let lineStart = start;
  lines.forEach((line, index) => {
    const tokens = result.tokens[index] ?? [];
    if (tokens.map((token) => token.content).join("") === line) {
      let at = lineStart;
      for (const token of tokens) {
        const attrs = token.content ? tokenAttributes(token) : null;
        if (attrs) ranges.push({ from: at, to: at + token.content.length, attrs });
        at += token.content.length;
      }
    }
    lineStart += line.length + 1;
  });
  return ranges;
}

/** The ProseMirror plugin that highlights the editor's code blocks (named `codeBlock`). */
export function codeHighlightPlugin(): Plugin<DecorationSet> {
  // Highlighted results by language and code, and the ones asked for that have not come back.
  const results = new Map<string, HighlightResult>();
  const asked = new Set<string>();
  let view: EditorView | null = null;

  const remember = (key: string, result: HighlightResult) => {
    results.delete(key);
    results.set(key, result);
    if (results.size > KEPT) {
      const oldest = results.keys().next().value;
      if (oldest !== undefined) results.delete(oldest);
    }
  };

  /** The block's result, or null while the highlighter works on it (it redraws then). */
  const resultFor = (language: string, code: string): HighlightResult | null => {
    const key = `${language}\n${code}`;
    const known = results.get(key);
    if (known) return known;
    if (asked.has(key)) return null;
    asked.add(key);
    const answer = lazyCodeHighlighter.highlight(
      {
        code,
        language: language as HighlightOptions["language"],
        themes: lazyCodeHighlighter.getThemes(),
        isIncomplete: false,
      },
      (late) => {
        asked.delete(key);
        remember(key, late);
        // Never inside the transaction that asked: the editor draws again after it.
        queueMicrotask(() => {
          const current = view;
          if (current && !current.isDestroyed) {
            current.dispatch(current.state.tr.setMeta(highlightKey, true));
          }
        });
      },
    );
    if (!answer) return null;
    asked.delete(key);
    remember(key, answer);
    return answer;
  };

  /** Decorations for every code block; a block still waiting keeps `previous`'s, moved along. */
  const decorate = (doc: PMNode, previous: DecorationSet | null): DecorationSet => {
    const decorations: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name !== "codeBlock") return true;
      const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
      const code = highlightedCode(node.textContent);
      const start = pos + 1;
      const result = code ? resultFor(language, code) : null;
      if (result) {
        for (const range of tokenRanges(code, result, start)) {
          decorations.push(Decoration.inline(range.from, range.to, range.attrs));
        }
      } else if (previous) {
        decorations.push(...previous.find(start, start + node.content.size));
      }
      return false;
    });
    return DecorationSet.create(doc, decorations);
  };

  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, state) => decorate(state.doc, null),
      apply: (tr, old) => {
        if (!tr.docChanged && !tr.getMeta(highlightKey)) return old;
        return decorate(tr.doc, old.map(tr.mapping, tr.doc));
      },
    },
    props: {
      decorations: (state) => highlightKey.getState(state),
    },
    view: (editorView) => {
      view = editorView;
      return {
        destroy: () => {
          view = null;
        },
      };
    },
  });
}
