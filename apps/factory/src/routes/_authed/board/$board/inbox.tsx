// Inbox: what waits on you. Tasks that ask you a question or wait for your approval (answer or
// approve right here), mentions of you, and tasks assigned to you, with unread state.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { Page } from "~/components/page";
import { throwRouteError } from "~/data/queries";
import { InboxHeaderActions, InboxList } from "~/features/inbox/inbox-list";
import { inboxQuery, validateInboxSearch } from "~/features/inbox/queries";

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
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <Page
      actions={<InboxHeaderActions board={board} />}
      crumbs={[
        { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
        { key: "inbox", label: "Inbox" },
      ]}
      containerClassName="max-w-[calc(var(--chat-content-max-width)+3rem)] px-6 pb-8"
      width="readable"
    >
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
