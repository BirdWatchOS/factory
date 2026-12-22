// Direct messages (D152) in the web app, the pure parts: how a conversation is named, what its
// composer says, and which conversations the sidebar's Direct messages section shows, in order.
// Tested in direct-model.test.ts.
import type { FunctionReturnType } from "~/lib/api";
import type { api } from "~/lib/api";

export type DirectConversation = FunctionReturnType<typeof api.direct.info>;
export type DirectMember = DirectConversation["members"][number];

/** How many conversations the sidebar section shows before "All direct messages". */
export const SIDEBAR_CONVERSATIONS = 15;
/** Most people you add to a conversation: you and 8 others (9 people). */
export const MAX_OTHERS = 8;

/** The other members, by name; for notes to yourself, none. */
export function othersOf(conversation: Pick<DirectConversation, "members">, me: string) {
  return conversation.members
    .filter((member) => member.principal !== me)
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** A member's name as the sidebar shows it: muted words for a deactivated account. */
export function memberName(member: DirectMember): string {
  return member.disabled ? `${member.name} (deactivated)` : member.name;
}

/**
 * The conversation's name: "Maya", "Maya and Toan", "Maya, Toan and 2 others", or
 * "Toan (you)" for notes to yourself.
 */
export function conversationName(
  conversation: Pick<DirectConversation, "members">,
  me: string,
): string {
  const others = othersOf(conversation, me);
  if (others.length === 0) {
    const self = conversation.members.find((member) => member.principal === me);
    return `${self?.name ?? "You"} (you)`;
  }
  const names = others.map((member) => member.name);
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  const rest = names.length - 2;
  return `${names[0]}, ${names[1]} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

/** The composer's placeholder: "Message Maya", "Message Maya, Toan", or "Jot something down". */
export function composerPlaceholder(
  conversation: Pick<DirectConversation, "members">,
  me: string,
): string {
  const others = othersOf(conversation, me);
  if (others.length === 0) return "Jot something down";
  return `Message ${others.map((member) => member.name).join(", ")}`;
}

/**
 * In a one-to-one with a deactivated person, the composer gives way to this line; a group
 * carries on. Null when you can write.
 */
export function blockedText(
  conversation: Pick<DirectConversation, "members">,
  me: string,
): string | null {
  const others = othersOf(conversation, me);
  const only = others.length === 1 ? others[0] : undefined;
  return only?.disabled ? `${only.name}'s account is deactivated.` : null;
}

/** Unread for the sidebar: muted conversations turn bold but count nothing. */
export function unreadOf(conversation: Pick<DirectConversation, "unread" | "muted">): {
  bold: boolean;
  count: number;
} {
  return {
    bold: conversation.unread > 0,
    count: conversation.muted ? 0 : conversation.unread,
  };
}

/**
 * The sidebar section's rows: open conversations (not closed, unless it is the one open now),
 * those with unread messages first, then the rest by latest message, at most `limit`.
 */
export function sidebarConversations(
  conversations: readonly DirectConversation[],
  active: string | null,
  limit = SIDEBAR_CONVERSATIONS,
): DirectConversation[] {
  const open = conversations.filter((c) => !c.closed || c.key === active);
  const byLatest = (a: DirectConversation, b: DirectConversation) =>
    b.lastMessageAt - a.lastMessageAt || a.key.localeCompare(b.key);
  const unread = open.filter((c) => c.unread > 0).toSorted(byLatest);
  const rest = open.filter((c) => c.unread === 0).toSorted(byLatest);
  return [...unread, ...rest].slice(0, limit);
}

/**
 * Every unread direct message that counts, for the tab title: not muted, and not in a
 * conversation you closed (the sidebar hides it until a newer message, which opens it again).
 */
export function directUnreadCount(conversations: readonly DirectConversation[]): number {
  return conversations.reduce((sum, c) => sum + (c.closed ? 0 : unreadOf(c).count), 0);
}

/** The principals to send to the server for these picked people, without you. */
export function peopleFor(picked: readonly string[], me: string): string[] {
  return [...new Set(picked.filter((principal) => principal !== me))].slice(0, MAX_OTHERS);
}
