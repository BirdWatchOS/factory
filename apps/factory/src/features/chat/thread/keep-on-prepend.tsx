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
  const previousFirst = previous.keys[0];
  if (previousFirst === undefined) return null;
  const prepended = next.keys[0] !== previousFirst;
  // Older replies came in only when the old first one is still there, further down.
  if (prepended && next.keys.indexOf(previousFirst) <= 0) return null;
  if (!prepended && previous.above === next.above) return null;
  const was = new Set(previous.keys);
  const loaded = new Set(next.keys);
  const shown = visible.filter((key) => was.has(key) && loaded.has(key));
  if (!prepended) return shown[0] ?? null;
  return shown.find((key) => key !== previousFirst) ?? (shown.length > 0 ? previousFirst : null);
}

export interface KeepOnPrependProps {
  head: ListHead;
  /** The keys of the items on screen, from the scroller. */
  visible: readonly string[];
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
    const key = replyToHold(previous.head, this.props.head, previous.visible);
    const port = this.props.viewport.current;
    const node = key === null ? null : this.props.rowFor(key);
    return key !== null && port && node ? { key, top: topIn(port, node) } : null;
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
