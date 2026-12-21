import { describe, expect, test } from "vitest";

import {
  blockedText,
  composerPlaceholder,
  conversationName,
  type DirectConversation,
  directUnreadCount,
  peopleFor,
  sidebarConversations,
  unreadOf,
} from "./direct-model";
import { validateNewMessageSearch } from "./new-message-page";
import { firstSend } from "./first-message";
import {
  dropPosted,
  newestByAuthor,
  shouldSendTyping,
  typingNow,
  typingText,
} from "./typing-model";

const ME = "user:toan";
const person = (handle: string, name: string, disabled = false) => ({
  principal: `user:${handle}`,
  handle,
  name,
  disabled,
});
const toan = person("toan", "Toan");
const maya = person("maya", "Maya");
const bo = person("bo", "Bo");
const cy = person("cy", "Cy");
const di = person("di", "Di");

function conversation(
  key: string,
  members: DirectConversation["members"],
  extra: Partial<DirectConversation> = {},
): DirectConversation {
  return {
    key,
    members,
    root: "1",
    lastMessageAt: 100,
    excerpt: "",
    lastMessage: "2",
    unread: 0,
    muted: false,
    closed: false,
    ...extra,
  };
}

describe("names", () => {
  test("one to one, two, many and notes to yourself", () => {
    expect(conversationName(conversation("a", [toan, maya]), ME)).toBe("Maya");
    expect(conversationName(conversation("a", [toan, maya, bo]), ME)).toBe("Bo and Maya");
    expect(conversationName(conversation("a", [toan, maya, bo, cy]), ME)).toBe(
      "Bo, Cy and 1 other",
    );
    expect(conversationName(conversation("a", [toan, maya, bo, cy, di]), ME)).toBe(
      "Bo, Cy and 2 others",
    );
    expect(conversationName(conversation("a", [toan]), ME)).toBe("Toan (you)");
  });

  test("the composer's words, and a deactivated person in a one to one", () => {
    expect(composerPlaceholder(conversation("a", [toan, maya]), ME)).toBe("Message Maya");
    expect(composerPlaceholder(conversation("a", [toan, maya, bo]), ME)).toBe("Message Bo, Maya");
    expect(composerPlaceholder(conversation("a", [toan]), ME)).toBe("Jot something down");
    const gone = person("maya", "Maya", true);
    expect(blockedText(conversation("a", [toan, gone]), ME)).toBe("Maya's account is deactivated.");
    // A group carries on.
    expect(blockedText(conversation("a", [toan, gone, bo]), ME)).toBeNull();
  });
});

describe("the sidebar section", () => {
  test("unread first, then by latest message; closed ones hidden unless open now", () => {
    const list = [
      conversation("old-unread", [toan, maya], { lastMessageAt: 10, unread: 2 }),
      conversation("new-read", [toan, bo], { lastMessageAt: 50 }),
      conversation("newest-read", [toan, cy], { lastMessageAt: 90 }),
      conversation("closed", [toan, di], { lastMessageAt: 95, closed: true }),
    ];
    expect(sidebarConversations(list, null).map((c) => c.key)).toEqual([
      "old-unread",
      "newest-read",
      "new-read",
    ]);
    expect(sidebarConversations(list, "closed").map((c) => c.key)).toContain("closed");
    expect(sidebarConversations(list, null, 2)).toHaveLength(2);
  });

  test("muted: bold, but no count, and not in the tab title", () => {
    const muted = conversation("m", [toan, maya], { unread: 3, muted: true });
    const loud = conversation("l", [toan, bo], { unread: 2 });
    expect(unreadOf(muted)).toEqual({ bold: true, count: 0 });
    expect(unreadOf(loud)).toEqual({ bold: true, count: 2 });
    expect(directUnreadCount([muted, loud])).toBe(2);
  });

  test("closed: not in the tab title, as it is not in the sidebar", () => {
    const closed = conversation("c", [toan, maya], { unread: 1, closed: true });
    const loud = conversation("l", [toan, bo], { unread: 2 });
    expect(directUnreadCount([closed, loud])).toBe(2);
  });
});

describe("New message", () => {
  test("?to= fills the picker with people, up to 8, without you", () => {
    expect(validateNewMessageSearch({ to: "Maya,@bo,bo,not a handle" }).to).toEqual([
      "user:maya",
      "user:bo",
    ]);
    expect(validateNewMessageSearch({}).to).toEqual([]);
    const nine = Array.from({ length: 10 }, (_, i) => `p${i}`).join(",");
    expect(validateNewMessageSearch({ to: nine }).to).toHaveLength(8);
    expect(peopleFor(["user:toan", "user:maya", "user:maya"], ME)).toEqual(["user:maya"]);
  });
});

describe("typing", () => {
  test("shows for a few seconds after the last hint, and sends at most every 3 seconds", () => {
    expect(typingNow({ "user:maya": 1000, "user:bo": 500 }, 2000)).toEqual([
      "user:bo",
      "user:maya",
    ]);
    expect(typingNow({ "user:maya": 1000 }, 8000)).toEqual([]);
    expect(typingText([])).toBe("");
    expect(typingText(["Maya"])).toBe("Maya is typing…");
    expect(typingText(["Maya", "Bo"])).toBe("Maya and Bo are typing…");
    expect(typingText(["Maya", "Bo", "Cy"])).toBe("Several people are typing…");
    expect(shouldSendTyping(null, 0)).toBe(true);
    expect(shouldSendTyping(1000, 2000)).toBe(false);
    expect(shouldSendTyping(1000, 4000)).toBe(true);
  });
});

describe("typing ends with the message", () => {
  test("someone's new message drops their line; others keep theirs", () => {
    const replies = [
      { id: "4", author: { actor: "user:maya" } },
      { id: "7", author: { actor: "user:bo" } },
      { id: "5", author: { actor: "user:maya" } },
    ];
    const before = newestByAuthor(replies);
    expect(before).toEqual({ "user:maya": "5", "user:bo": "7" });
    const after = newestByAuthor([...replies, { id: "9", author: { actor: "user:maya" } }]);
    const seen = { "user:maya": 1000, "user:bo": 1200, "user:cy": 1300 };
    expect(dropPosted(seen, before, after)).toEqual({ "user:bo": 1200, "user:cy": 1300 });
    // Nothing new: the same object, so nothing renders again.
    expect(dropPosted(seen, before, before)).toBe(seen);
    // Someone's first message drops them too.
    const cyPosts = newestByAuthor([...replies, { id: "8", author: { actor: "user:cy" } }]);
    expect(Object.keys(dropPosted(seen, before, cyPosts))).toEqual(["user:maya", "user:bo"]);
  });
});

describe("the first message", () => {
  test("a text sent before keeps its idempotency key; a new text gets a new one", () => {
    expect(firstSend({ idempotencyKey: "k1" })).toBe("k1");
    const fresh = firstSend({ idempotencyKey: null });
    expect(fresh).not.toBe("");
    expect(firstSend({ idempotencyKey: null })).not.toBe(fresh);
  });
});
