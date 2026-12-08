// The tab title: the page, the board and the app, with what is new in front.
// "(3) #general · main · Factory" while 3 things need you (the Inbox count), "* Tasks · main ·
// Factory" while only channels are unread, "#8 Fix the login · main · Factory" with a thread open.
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import type { Sidebar } from "~/data/queries";
import { api } from "~/lib/api";
import { titleOf } from "~/lib/board";

import type { Section } from "./shell-context";

const PAGE_TITLES: Partial<Record<Section, string>> = {
  activity: "Activity",
  inbox: "Inbox",
  tasks: "Tasks",
  settings: "Settings",
};

export function tabTitle({
  board,
  section,
  channel,
  thread,
  sidebar,
}: {
  board: string;
  section: Section;
  channel: string | null;
  thread: { number: number; title: string | null } | null;
  sidebar: Sidebar;
}): string {
  const page = thread
    ? `#${thread.number}${thread.title ? ` ${thread.title}` : ""}`
    : channel !== null
      ? `#${channel}`
      : (PAGE_TITLES[section] ?? null);
  const needsYou = sidebar.unreadMentions + sidebar.needsYou;
  const prefix =
    needsYou > 0 ? `(${needsYou}) ` : sidebar.channels.some((each) => each.unread) ? "* " : "";
  return prefix + [page, board, "Factory"].filter(Boolean).join(" · ");
}

/**
 * Keeps document.title current. The route head sets "<board> · Factory" for the server's HTML;
 * this takes over in the browser and puts it back after every navigation the router renders.
 */
export function useTabTitle({
  board,
  section,
  channel,
  thread,
  sidebar,
}: {
  board: string;
  section: Section;
  channel: string | null;
  thread: number | null;
  sidebar: Sidebar;
}): void {
  const router = useRouter();
  // "skip", not enabled: false: the Convex query client subscribes to every query in the cache,
  // even a disabled one. Same arguments as q.thread, so it shares the thread view's cache.
  const { data } = useQuery(
    convexQuery(api.board.thread, thread === null ? "skip" : { board, id: String(thread) }),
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
  });
  useEffect(() => {
    document.title = title;
    return router.subscribe("onRendered", () => {
      document.title = title;
    });
  }, [router, title]);
}
