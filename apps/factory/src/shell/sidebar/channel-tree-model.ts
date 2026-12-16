// The channel tree from flat channel paths: "eng" holds "eng/db". A parent that is not a
// channel itself becomes a folder that only groups its channels. Pure, so it is tested.
import type { SidebarChannel } from "~/data/queries";

export interface ChannelNode {
  /** The full path; also the node's id. */
  path: string;
  /** The last segment, shown in the row. */
  name: string;
  /** The parent's path, or null at the top level. */
  parent: string | null;
  /** The channel, or null for a folder that only groups channels. */
  channel: SidebarChannel | null;
  children: ChannelNode[];
}

// Code point order, not localeCompare, so the order never depends on the browser's locale.
function byName(a: ChannelNode, b: ChannelNode): number {
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}

function sortTree(nodes: ChannelNode[]): void {
  nodes.sort(byName);
  for (const node of nodes) sortTree(node.children);
}

export function buildChannelTree(channels: readonly SidebarChannel[]): ChannelNode[] {
  const nodes = new Map<string, ChannelNode>();
  const roots: ChannelNode[] = [];
  const ensure = (path: string): ChannelNode => {
    const existing = nodes.get(path);
    if (existing) return existing;
    const at = path.lastIndexOf("/");
    const parent = at === -1 ? null : path.slice(0, at);
    const node: ChannelNode = {
      path,
      name: at === -1 ? path : path.slice(at + 1),
      parent,
      channel: null,
      children: [],
    };
    nodes.set(path, node);
    if (parent === null) roots.push(node);
    else ensure(parent).children.push(node);
    return node;
  };
  for (const channel of channels) ensure(channel.path).channel = channel;
  sortTree(roots);
  return roots;
}

function walk(nodes: readonly ChannelNode[], visit: (node: ChannelNode) => void): void {
  for (const node of nodes) {
    visit(node);
    walk(node.children, visit);
  }
}

/** Channel paths in the order the sidebar shows them, for Alt+↑ and Alt+↓. */
export function channelOrder(channels: readonly SidebarChannel[]): string[] {
  const order: string[] = [];
  walk(buildChannelTree(channels), (node) => {
    if (node.channel) order.push(node.path);
  });
  return order;
}

export interface Activity {
  unread: boolean;
  mentions: number;
}

/** Unread state of the channels given, such as a collapsed section. */
export function activityOf(
  channels: readonly SidebarChannel[],
  active: string | null = null,
): Activity {
  let unread = false;
  let mentions = 0;
  for (const channel of channels) {
    if (channel.path === active) continue;
    unread ||= channel.unread;
    mentions += channel.mentions;
  }
  return { unread, mentions };
}

/** The open channel drops its own activity but still shows what its folded children hide. */
export function rowActivity(channel: Activity, active: boolean, hidden: Activity | null): Activity {
  return {
    unread: (!active && channel.unread) || (hidden?.unread ?? false),
    mentions: (active ? 0 : channel.mentions) + (hidden?.mentions ?? 0),
  };
}

/** Unread state of everything under a node (not the node itself), for a folded parent. */
export function descendantActivity(node: ChannelNode): Activity {
  const channels: SidebarChannel[] = [];
  walk(node.children, (each) => {
    if (each.channel) channels.push(each.channel);
  });
  return activityOf(channels);
}

/** True when `path` is a parent, grandparent and so on of `of`. */
export function isAncestor(path: string, of: string | null): boolean {
  return of !== null && of.startsWith(`${path}/`);
}
