// Highlighted code in the description editor, as the read-only view shows it (D153): each code
// block's text goes through the same highlighter the read-only view's Streamdown uses
// (packages/ui markdown-code.ts, Shiki with GitHub's light and dark themes), and each token gets
// the same classes and colour variables Streamdown puts on its token spans. So the code keeps its
// colours when the editor takes over, and while someone types the colours follow. The highlighter
// keeps what it has highlighted, so text the read-only view showed is highlighted in the editor's
// first frame. Typed code is highlighted once typing pauses and the highlighter answers, with the
// old colours moved along with the text until then; a code block the edit did not touch keeps
// its colours as they are.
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

/** How long typing must pause before the highlighter is asked about the typed code. */
export const TYPING_PAUSE_MS = 150;

/**
 * How long the highlighter may take to answer before the code may be asked about again: a
 * highlight that fails (the highlighter's code did not load) never answers.
 */
export const ANSWER_WAIT_MS = 10_000;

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

/** The editor's code blocks (named `codeBlock`) and their positions. */
function codeBlocks(doc: PMNode): { node: PMNode; pos: number }[] {
  const blocks: { node: PMNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") {
      blocks.push({ node, pos });
      return false;
    }
    return !node.isTextblock;
  });
  return blocks;
}

/** A code block's language, the code the highlighter gets, and the two as one key. */
function blockCode(node: PMNode): { language: string; code: string; key: string } {
  const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const code = highlightedCode(node.textContent);
  return { language, code, key: `${language}\n${code}` };
}

/** The ProseMirror plugin that highlights the editor's code blocks (named `codeBlock`). */
export function codeHighlightPlugin(): Plugin<DecorationSet> {
  // Highlighted results by language and code, and the ones asked for that have not come back
  // (each with the timer that lets it be asked again).
  const results = new Map<string, HighlightResult>();
  const asked = new Map<string, ReturnType<typeof setTimeout>>();
  let view: EditorView | null = null;
  // The newest document, and the timer that waits for typing to pause.
  let latest: PMNode | null = null;
  let pause: ReturnType<typeof setTimeout> | undefined;

  const remember = (key: string, result: HighlightResult) => {
    results.delete(key);
    results.set(key, result);
    if (results.size > KEPT) {
      const oldest = results.keys().next().value;
      if (oldest !== undefined) results.delete(oldest);
    }
  };

  const settle = (key: string) => {
    clearTimeout(asked.get(key));
    asked.delete(key);
  };

  /** Draws again the code blocks whose code is one of `keys`, once their colours are in. */
  const redraw = (keys: string[]) => {
    // Never inside the transaction that asked: the editor draws again after it.
    queueMicrotask(() => {
      const current = view;
      if (current && !current.isDestroyed) {
        current.dispatch(current.state.tr.setMeta(highlightKey, keys));
      }
    });
  };

  /** The code's colours, or null while the highlighter works on them (it redraws then). */
  const ask = (language: string, code: string, key: string): HighlightResult | null => {
    const known = results.get(key);
    if (known) return known;
    if (asked.has(key)) return null;
    // An answer that never comes (a failed highlight) frees the code to be asked about again.
    asked.set(
      key,
      setTimeout(() => asked.delete(key), ANSWER_WAIT_MS),
    );
    const answer = lazyCodeHighlighter.highlight(
      {
        code,
        language: language as HighlightOptions["language"],
        themes: lazyCodeHighlighter.getThemes(),
        isIncomplete: false,
      },
      (late) => {
        settle(key);
        remember(key, late);
        redraw([key]);
      },
    );
    if (!answer) return null;
    settle(key);
    remember(key, answer);
    return answer;
  };

  /** Once typing has paused: asks about every code block whose colours are not known yet. */
  const askAfterPause = () => {
    clearTimeout(pause);
    pause = setTimeout(() => {
      pause = undefined;
      if (!latest) return;
      const ready: string[] = [];
      for (const { node } of codeBlocks(latest)) {
        const { language, code, key } = blockCode(node);
        if (code && !results.has(key) && ask(language, code, key)) ready.push(key);
      }
      if (ready.length > 0) redraw(ready);
    }, TYPING_PAUSE_MS);
  };

  const blockDecorations = (code: string, result: HighlightResult, start: number) =>
    tokenRanges(code, result, start).map((range) =>
      Decoration.inline(range.from, range.to, range.attrs),
    );

  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, state) => {
        latest = state.doc;
        const decorations: Decoration[] = [];
        for (const { node, pos } of codeBlocks(state.doc)) {
          const { language, code, key } = blockCode(node);
          const result = code ? ask(language, code, key) : null;
          if (result) decorations.push(...blockDecorations(code, result, pos + 1));
        }
        return DecorationSet.create(state.doc, decorations);
      },
      apply: (tr, old) => {
        const meta: unknown = tr.getMeta(highlightKey);
        const arrived = Array.isArray(meta) ? new Set<unknown>(meta) : null;
        if (!tr.docChanged && !arrived) return old;
        latest = tr.doc;
        let set = tr.docChanged ? old.map(tr.mapping, tr.doc) : old;
        // The code blocks the change left as they were, where they were before it.
        const before = new Map<PMNode, number>();
        if (tr.docChanged) {
          for (const { node, pos } of codeBlocks(tr.before)) before.set(node, pos);
        }
        // Text put in from elsewhere (the saved description, another person's save) is asked
        // about at once; the person's own typing waits for a pause.
        const now = tr.getMeta("addToHistory") === false;
        let waiting = false;
        for (const { node, pos } of codeBlocks(tr.doc)) {
          const was = before.get(node);
          const moved = was === undefined ? null : tr.mapping.mapResult(was, 1);
          const kept = !tr.docChanged || (moved !== null && !moved.deleted && moved.pos === pos);
          if (kept && !arrived) continue;
          const { language, code, key } = blockCode(node);
          if (kept && !arrived?.has(key)) continue;
          const result = !code ? null : now ? ask(language, code, key) : results.get(key);
          if (code && !result) {
            // The old colours, moved along with the text, stay until the new ones are in.
            if (!now) waiting = true;
            continue;
          }
          const start = pos + 1;
          set = set.remove(set.find(start, start + node.content.size));
          if (result) set = set.add(tr.doc, blockDecorations(code, result, start));
        }
        if (waiting) askAfterPause();
        return set;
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
          latest = null;
          clearTimeout(pause);
          for (const timer of asked.values()) clearTimeout(timer);
          asked.clear();
        },
      };
    },
  });
}
