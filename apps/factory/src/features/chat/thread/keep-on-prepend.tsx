// Keeps the replies on screen exactly in place when a page of older replies lands above them.
//
// The scroller's own restore (preserveScrollOnPrepend in @shadcn/react's message scroller) keeps
// the first item on screen at its place. That item is often the first reply that was loaded, and
// the page landing above it changes that very item: it gains the 12px gap above a reply that is
// not first, or joins the group of the reply before it and loses its name line. Its top stayed
// put while everything under it moved by that much. This keeps a reply that the landing page
// cannot change (any loaded reply but the first) in place instead.
//
// A class, for getSnapshotBeforeUpdate: the only hook that measures the list just before React
// changes it, so the reply's place before the page landed is known to the pixel.
import { Component, type ReactNode, type RefObject } from "react";

/** The reply to hold still, and where it sat in the viewport. */
interface Held {
  key: string;
  top: number;
}

/** What sits above the replies, and the replies, as the list showed them. */
export interface ListHead {
  /** What shows above the first reply: the opening post, a "Try again" row. Any change counts. */
  above: string;
  /** The reply items' keys, oldest first. */
  keys: readonly string[];
}

/**
 * Whether the list changed above its replies: older replies landed above the first one (still
 * loaded, further down), or what sits above them changed. Not a page let go from the top, a new
 * window or a thread's first page.
 */
export function changedAbove(previous: ListHead, next: ListHead): boolean {
  const previousFirst = previous.keys[0];
  if (previousFirst === undefined) return false;
  if (next.keys[0] !== previousFirst) return next.keys.indexOf(previousFirst) > 0;
  return previous.above !== next.above;
}

/**
 * The reply to hold still while the list changes above its replies: older replies landed above
 * the first one, or what sits above them changed. The first reply on screen that is still loaded,
 * except a first reply that older ones now precede (the only loaded reply such a page changes),
 * unless it is all that shows. Null when nothing changed above the replies.
 */
export function replyToHold(
  previous: ListHead,
  next: ListHead,
  visible: readonly string[],
): string | null {
  if (!changedAbove(previous, next)) return null;
  const previousFirst = previous.keys[0]!;
  const prepended = next.keys[0] !== previousFirst;
  const was = new Set(previous.keys);
  const loaded = new Set(next.keys);
  const shown = visible.filter((key) => was.has(key) && loaded.has(key));
  if (!prepended) return shown[0] ?? null;
  return shown.find((key) => key !== previousFirst) ?? (shown.length > 0 ? previousFirst : null);
}

export interface KeepOnPrependProps {
  head: ListHead;
  /**
   * The keys of the items on screen, from the scroller, as last reported: a ref, so a scroll step
   * renders nothing here.
   */
  visible: RefObject<readonly string[]>;
  viewport: RefObject<HTMLElement | null>;
  /** Finds a reply's own row, inside its item. */
  rowFor: (key: string) => HTMLElement | null;
  children: ReactNode;
}

function topIn(port: HTMLElement, node: HTMLElement): number {
  return node.getBoundingClientRect().top - port.getBoundingClientRect().top;
}

export class KeepOnPrepend extends Component<KeepOnPrependProps> {
  override getSnapshotBeforeUpdate(previous: KeepOnPrependProps): Held | null {
    const next = this.props.head;
    const port = this.props.viewport.current;
    if (!port || !changedAbove(previous.head, next)) return null;
    // The scroller's list of items on screen comes a frame after its observer reports, so it can
    // still be empty (a cached older page that lands right after the panel opens) or hold no
    // reply. The replies on screen are then measured here, as the scroller's own restore did.
    const key =
      replyToHold(previous.head, next, this.props.visible.current) ??
      replyToHold(previous.head, next, this.repliesOnScreen(port, previous.head.keys));
    const node = key === null ? null : this.props.rowFor(key);
    return key !== null && node ? { key, top: topIn(port, node) } : null;
  }

  /** The loaded replies whose rows show in the viewport, oldest first. */
  private repliesOnScreen(port: HTMLElement, keys: readonly string[]): string[] {
    const { top, bottom } = port.getBoundingClientRect();
    const shown: string[] = [];
    for (const key of keys) {
      const rect = this.props.rowFor(key)?.getBoundingClientRect();
      if (!rect) continue;
      if (rect.top >= bottom) break;
      if (rect.bottom > top) shown.push(key);
    }
    return shown;
  }

  override componentDidUpdate(
    _previous: KeepOnPrependProps,
    _state: unknown,
    held: Held | null,
  ): void {
    const port = this.props.viewport.current;
    const node = held === null ? null : this.props.rowFor(held.key);
    if (held === null || !port || !node) return;
    const shift = topIn(port, node) - held.top;
    if (shift !== 0) port.scrollTop += shift;
  }

  override render(): ReactNode {
    return this.props.children;
  }
}
