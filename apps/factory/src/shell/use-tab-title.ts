// The tab title: the page, the board and the app, with what is new in front.
// "(3) #general · main · Factory" while 3 things need you (the Inbox count and unread direct
// messages that are not muted), "* Tasks · main · Factory" while only channels are unread,
// "#8 Fix the login · main · Factory" with a thread open.
import { useQuery } from "@tanstack/react-query";
import { useAddressEffect } from "~/lib/router";
import { useEffect } from "react";

import { boardQuery } from "~/data/board-query";
import type { Sidebar } from "~/data/queries";
import { inboxBadgeCount } from "~/features/inbox/queries";
import { api } from "~/lib/api";
import { titleOf } from "~/lib/board";

import type { Section } from "./shell-context";

const PAGE_TITLES: Partial<Record<Section, string>> = {
  activity: "Activity",
  inbox: "Inbox",
  tasks: "Tasks",
  direct: "Direct messages",
};

export function tabTitle({
  board,
  section,
  channel,
  thread,
  sidebar,
  directUnread = 0,
}: {
  board: string;
  section: Section;
  channel: string | null;
  thread: { number: number; title: string | null } | null;
  sidebar: Sidebar;
  /** Unread direct messages that count (not muted). */
  directUnread?: number;
}): string {
  const page = thread
    ? `#${thread.number}${thread.title ? ` ${thread.title}` : ""}`
    : channel !== null
      ? `#${channel}`
      : (PAGE_TITLES[section] ?? null);
  const needsYou = inboxBadgeCount(sidebar) + directUnread;
  const prefix =
    needsYou > 0 ? `(${needsYou}) ` : sidebar.channels.some((each) => each.unread) ? "* " : "";
  return prefix + [page, board, "Factory"].filter(Boolean).join(" · ");
}

/**
 * Keeps document.title current. Each page's metadata sets "<board> · Factory" for the static
 * HTML; this takes over in the browser and puts it back after every navigation renders.
 */
export function useTabTitle({
  board,
  section,
  channel,
  thread,
  sidebar,
  directUnread,
}: {
  board: string;
  section: Section;
  channel: string | null;
  thread: number | null;
  sidebar: Sidebar;
  directUnread: number;
}): void {
  // "skip" with no thread open: one shared cache entry that fetches nothing. Same arguments as
  // q.thread, so it shares the thread view's cache.
  const { data } = useQuery(
    boardQuery(api.board.thread, thread === null ? "skip" : { board, id: String(thread) }),
  );
  const title = tabTitle({
    board,
    section,
    channel,
    thread:
      thread === null
        ? null
        : { number: thread, title: data ? (data.root.title ?? titleOf(data.root.text)) : null },
    sidebar,
    directUnread,
  });
  useEffect(() => {
    document.title = title;
  }, [title]);
  useAddressEffect(() => {
    document.title = title;
  });
}
