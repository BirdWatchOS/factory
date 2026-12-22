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
// leaves then, in the same frame.
// Ours, written for Factory.
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { applyCodeScroll, CODE_BLOCK, CODE_BLOCK_BUTTONS, type CodeCarry } from "./code-carry";

/** The element of a React node view, which TipTap fills once React has drawn it. */
const NODE_VIEW = ".react-renderer";
/** A node view React has drawn: its NodeViewWrapper, not only its content's element. */
const DRAWN_NODE_VIEW = ":scope > [data-node-view-wrapper]:not([data-node-view-content-react])";
/** How long the editor waits for its node views before it shows anyway. */
const NODE_VIEWS_WAIT_MS = 1000;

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

/**
 * Where the caret goes in a scrolled code block that takes keyboard focus: on the first line whose
 * text reaches the block's visible left edge, there, so the code stays where it is scrolled to
 * and the arrow keys go on from what shows. null: no line reaches it (the caret then goes to the
 * block's start).
 */
function visibleCodePosition(view: EditorView, pre: HTMLElement): number | null {
  const box = pre.getBoundingClientRect();
  const style = getComputedStyle(pre);
  const line = Number.parseFloat(style.lineHeight) || 20;
  const top = box.top + (Number.parseFloat(style.paddingTop) || 0);
  const lines = Math.max(
    1,
    Math.round((pre.scrollHeight - (Number.parseFloat(style.paddingTop) || 0)) / line),
  );
  for (let index = 0; index < lines; index++) {
    const y = top + (index + 0.5) * line;
    if (y > box.bottom) break;
    const found = view.posAtCoords({ left: box.left + 1, top: y });
    if (!found) continue;
    const at = view.coordsAtPos(found.pos);
    if (at.left >= box.left - 1 && at.left <= box.right) return found.pos;
  }
  return null;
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
  const pos = visibleCodePosition(view, pre) ?? (code ? view.posAtDOM(code, 0) : null);
  if (pos === null) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  view.focus();
  // Putting the caret in may scroll the code to it; the code stays where it was.
  applyCodeScroll(pres, carry);
}
