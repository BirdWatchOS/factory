// The description editor's side of taking over the read-only view's code blocks (code-carry.ts):
// when the editor has really drawn them, and how its blocks take their scroll and focus.
//
// TipTap draws a React node view (each code block, code-block-view.tsx) a moment after the
// editor's text: EditorContent makes the node views as it mounts, and each one renders into its
// element in a later microtask, so for that moment a code block's element holds only its text,
// with no frame, no pre and no Download or Copy. That is still before the browser paints, but
// after React's layout effects: a takeover in those effects found no code block, so the code's
// scroll went back to 0 and focus fell to the page as the read-only view left. The editor
// counts as drawn only once every node view is (whenNodeViewsDrawn), and the read-only view
// leaves then, in the same frame. When they take longer than NODE_VIEWS_WAIT_MS (a slow device),
// the editor shows without them, and its code blocks take over the scroll and focus once they
// are drawn (takeOverCode). With focus in a code block, the caret stays in view as it moves:
// the code scrolls sideways to it (revealCodeCaret).
// Ours, written for Factory.
import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { applyCodeScroll, CODE_BLOCK, CODE_BLOCK_BUTTONS, type CodeCarry } from "./code-carry";

/** The element of a React node view, which TipTap fills once React has drawn it. */
const NODE_VIEW = ".react-renderer";
/** A node view React has drawn: its NodeViewWrapper, not only its content's element. */
const DRAWN_NODE_VIEW = ":scope > [data-node-view-wrapper]:not([data-node-view-content-react])";
/** How long the editor waits for its node views before it shows anyway. */
const NODE_VIEWS_WAIT_MS = 1000;
/** How long an editor that showed before its node views still waits to take over the code. */
const LATE_NODE_VIEWS_WAIT_MS = 10_000;

/** Whether React has drawn every node view under `root` (the editor's element). */
export function nodeViewsDrawn(root: ParentNode): boolean {
  for (const element of root.querySelectorAll(NODE_VIEW)) {
    if (!element.querySelector(DRAWN_NODE_VIEW)) return false;
  }
  return true;
}

/**
 * Calls `drawn` once React has drawn every node view under `root`, which TipTap does in a
 * microtask after the editor mounts (so still before the browser paints), or after `wait` ms in
 * case one never is. Answers how to stop waiting. When they are drawn already, call nothing:
 * check nodeViewsDrawn first.
 */
export function whenNodeViewsDrawn(
  root: Node & ParentNode,
  drawn: () => void,
  wait: number = NODE_VIEWS_WAIT_MS,
): () => void {
  let over = false;
  const stop = () => {
    over = true;
    observer.disconnect();
    clearTimeout(timer);
  };
  const done = () => {
    if (over) return;
    stop();
    drawn();
  };
  const observer = new MutationObserver(() => {
    if (nodeViewsDrawn(root)) done();
  });
  const timer = setTimeout(done, wait);
  observer.observe(root, { childList: true, subtree: true });
  return stop;
}

/** The part of a code block's pre that the caret helpers read and write. */
export interface CodePre {
  scrollLeft: number;
  scrollTop: number;
  scrollHeight: number;
  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number };
}

/** The part of the editor's view that the caret helpers ask. */
type CaretView = Pick<EditorView, "posAtCoords" | "coordsAtPos" | "state">;

/** How far inside a code block's visible edges the caret is kept, so it always draws. */
const CARET_MARGIN = 2;

/**
 * Where the caret goes in a scrolled code block that takes keyboard focus: at the block's visible
 * left edge, on the first line from the top of its visible part whose text reaches that edge, so
 * the code stays where it is scrolled to, the caret shows, and the arrow keys go on from what
 * shows. null: no visible line reaches it (the caret then goes to the block's start).
 */
export function visibleCodePosition(
  view: CaretView,
  pre: CodePre,
  style: { lineHeight: string; paddingTop: string },
): number | null {
  const box = pre.getBoundingClientRect();
  const line = Number.parseFloat(style.lineHeight) || 20;
  const padding = Number.parseFloat(style.paddingTop) || 0;
  // The first line's top on the page, with the code scrolled down when it scrolls that way.
  const first = box.top + padding - pre.scrollTop;
  const lines = Math.max(1, Math.round((pre.scrollHeight - padding) / line));
  const edge = box.left + CARET_MARGIN;
  for (let index = 0; index < lines; index++) {
    const y = first + (index + 0.5) * line;
    if (y < box.top) continue;
    if (y > box.bottom) break;
    const found = view.posAtCoords({ left: edge, top: y });
    if (!found) continue;
    let pos = found.pos;
    let at = view.coordsAtPos(pos);
    // The nearest gap between letters can be just left of the edge, under it: take the next
    // one, when it is on the same line.
    if (at.left < edge && pos < view.state.doc.content.size) {
      const next = view.coordsAtPos(pos + 1);
      if (Math.abs(next.top - at.top) < line / 2 && next.left > at.left) {
        pos += 1;
        at = next;
      }
    }
    if (at.left >= edge && at.left <= box.right - CARET_MARGIN) return pos;
  }
  return null;
}

/**
 * Where a code block's pre scrolls sideways so the caret at `caret` (its left on the page)
 * shows: its scroll now when it shows already, else just far enough.
 */
export function scrollLeftToShow(
  box: { left: number; right: number },
  scrollLeft: number,
  caret: number,
): number {
  const left = box.left + CARET_MARGIN;
  const right = box.right - CARET_MARGIN;
  if (caret < left) return Math.max(0, scrollLeft - (left - caret));
  if (caret > right) return scrollLeft + (caret - right);
  return scrollLeft;
}

/**
 * Scrolls the code block that holds the caret sideways so the caret shows, as a text box does:
 * ProseMirror scrolls the page to the caret, not a code block's own scroll. Only with focus in
 * the editor, so a caret nobody sees never moves the code.
 */
export function revealCodeCaret(view: EditorView): void {
  if (!view.hasFocus()) return;
  const { head, $head } = view.state.selection;
  if (!$head.parent.type.spec.code) return;
  const { node } = view.domAtPos(head);
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  const pre = element?.closest("pre");
  if (!pre || !view.dom.contains(pre)) return;
  const next = scrollLeftToShow(
    pre.getBoundingClientRect(),
    pre.scrollLeft,
    view.coordsAtPos(head).left,
  );
  if (next !== pre.scrollLeft) pre.scrollLeft = next;
}

/** Keeps the caret in view in a code block as it moves (revealCodeCaret). */
export function revealCodeCaretPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey("descriptionRevealCodeCaret"),
    view: () => ({
      update: (view, previous) => {
        if (view.state.selection.eq(previous.selection)) return;
        revealCodeCaret(view);
      },
    }),
  });
}

/**
 * Takes over the read-only view's code blocks: their scroll, and focus when `focus` (the editor
 * loaded on its own, not from the person's click, Tab or key). Focus on a block's Download or
 * Copy goes to the editor's same button; focus on its code puts the caret in the code, at once:
 * not a frame later, as TipTap's focus command does, so the page never has no focus between.
 */
export function keepCodeBlocks(editor: Editor, carry: CodeCarry, focus: boolean): void {
  if (editor.isDestroyed) return;
  const { view } = editor;
  const blocks = [...view.dom.querySelectorAll(CODE_BLOCK)];
  const pres = blocks.map((block) => block.querySelector<HTMLPreElement>("pre"));
  applyCodeScroll(pres, carry);
  if (!focus || !carry.focus) return;
  const block = blocks[carry.focus.block];
  if (!block) return;
  if (carry.focus.button !== null) {
    const buttons = block.querySelectorAll<HTMLElement>(CODE_BLOCK_BUTTONS);
    buttons[carry.focus.button]?.focus({ preventScroll: true });
    return;
  }
  const pre = pres[carry.focus.block];
  if (!pre) return;
  // The code's own element is the node's content: its start is the code's first character.
  const code = pre.querySelector("code");
  const pos =
    visibleCodePosition(view, pre, getComputedStyle(pre)) ?? (code ? view.posAtDOM(code, 0) : null);
  if (pos === null) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  view.focus();
  // Putting the caret in may scroll the code to it; the code stays where it was, and the caret
  // shows there. In this order: revealCodeCaret does nothing before the editor has focus, and
  // the kept scroll must come before it. When no visible line reaches the left edge (the lines
  // that show are shorter than how far the code is scrolled), the caret went to the block's
  // start, and the code scrolls back to it: its kept scroll is lost, the price of a caret that
  // shows.
  applyCodeScroll(pres, carry);
  revealCodeCaret(view);
}

/**
 * keepCodeBlocks as soon as the editor's node views are drawn: now when they are, else once they
 * are, as when the editor showed without them on a slow device. Then the code takes its scroll,
 * and focus only when the page has none by then (it fell to the page as the read-only view left),
 * so a click or a key since keeps its place. Answers how to stop waiting.
 */
export function takeOverCode(editor: Editor, carry: CodeCarry, focus: boolean): () => void {
  if (editor.isDestroyed) return () => {};
  const root = editor.view.dom;
  if (nodeViewsDrawn(root)) {
    keepCodeBlocks(editor, carry, focus);
    return () => {};
  }
  return whenNodeViewsDrawn(
    root,
    () => {
      // Never drawn: there is no code block to take over.
      if (editor.isDestroyed || !nodeViewsDrawn(root)) return;
      const active = document.activeElement;
      keepCodeBlocks(editor, carry, focus && (active === null || active === document.body));
    },
    LATE_NODE_VIEWS_WAIT_MS,
  );
}
