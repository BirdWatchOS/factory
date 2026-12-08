// Inbox: what waits on you. Tasks that ask you a question or wait for your approval (answer or
// approve right here), mentions of you, and tasks assigned to you, with unread state.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { Page } from "~/components/page";
import { PageHeading } from "~/components/page-heading";
import { throwRouteError } from "~/data/queries";
import { InboxHeaderActions, InboxList } from "~/features/inbox/inbox-list";
import { inboxCounts, inboxQuery, validateInboxSearch } from "~/features/inbox/queries";

export const Route = createFileRoute("/_authed/board/$board/inbox")({
  validateSearch: validateInboxSearch,
  loader: async ({ context: { queryClient }, params: { board }, cause }) => {
    if (cause !== "enter") {
      void queryClient.prefetchQuery(inboxQuery(board));
      return;
    }
    try {
      await queryClient.ensureQueryData(inboxQuery(board));
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: ({ params }) => ({ meta: [{ title: `Inbox · ${params.board} · Factory` }] }),
  component: InboxPage,
});

function InboxPage() {
  const { board } = Route.useParams();
  const search = Route.useSearch();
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
  const navigate = useNavigate({ from: Route.fullPath });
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
