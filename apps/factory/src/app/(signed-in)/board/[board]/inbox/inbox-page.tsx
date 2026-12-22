"use client";
// Inbox: what waits on you. Tasks that ask you a question or wait for your approval (answer or
// approve right here), mentions of you, and tasks assigned to you, with unread state.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx.
import { useQuery } from "@tanstack/react-query";

import { Page } from "~/components/page";
import { PageHeading } from "~/components/page-heading";
import { InboxHeaderActions, InboxList } from "~/features/inbox/inbox-list";
import { inboxCounts, inboxQuery, validateInboxSearch } from "~/features/inbox/queries";
import { validateBoardSearch } from "~/lib/board-search";
import { Link, useNavigate, useBoardParams, type Search, useSearch } from "~/lib/router";

/** The page's own search, and the board's (?task=, ?thread=, ?message=). */
function validateSearch(search: Search) {
  return { ...validateBoardSearch(search), ...validateInboxSearch(search) };
}

export function InboxPage() {
  const board = useBoardParams().board ?? "";
  const search = useSearch(validateSearch);
  const { data } = useQuery(inboxQuery(board));
  const unread = data ? inboxCounts(data).unread : 0;
  const mentions = data?.mentions.length ?? 0;
  const description =
    [
      unread > 0 ? `${unread} unread` : null,
      mentions > 0 ? `${mentions} ${mentions === 1 ? "mention" : "mentions"}` : null,
    ]
      .filter(Boolean)
      .join(" · ") || undefined;
  const navigate = useNavigate();
  return (
    <Page
      actions={<InboxHeaderActions board={board} />}
      crumbs={[
        { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
        { key: "inbox", label: "Inbox" },
      ]}
      containerClassName="max-w-[calc(var(--chat-content-max-width)+3rem)] px-6 pb-8 gap-3"
      width="readable"
    >
      <PageHeading title="Inbox" description={description} className="mb-1" />
      <InboxList
        board={board}
        onTabChange={(tab) => void navigate({ search: (prev) => ({ ...prev, tab }) })}
        selectedThread={
          (search.task ?? search.thread) === undefined ? null : String(search.task ?? search.thread)
        }
        tab={search.tab}
      />
    </Page>
  );
}
