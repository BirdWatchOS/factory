// The board layout: loads the signed-in person, the sidebar and the board list, then renders
// the app shell (shell/app-shell.tsx) around the board's pages. ?task= or ?thread= opens a
// panel on any board page; ?message= highlights a reply. ?thread= also accepts tasks.
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { NoProfile } from "~/components/no-profile";
import { LiveUpdates } from "~/data/live-updates";
import { q, throwRouteError } from "~/data/queries";
import { validateBoardSearch } from "~/lib/board-search";
import { AppShell } from "~/shell/app-shell";

export const Route = createFileRoute("/_authed/board/$board")({
  validateSearch: validateBoardSearch,
  loader: async ({ context: { queryClient }, params: { board } }) => {
    try {
      const me = await queryClient.ensureQueryData(q.me());
      if (me) {
        await Promise.all([
          queryClient.ensureQueryData(q.sidebar(board)),
          queryClient.ensureQueryData(q.boards()),
        ]);
      }
    } catch (error) {
      throwRouteError(error);
    }
  },
  // The browser keeps a fuller title current (shell/use-tab-title.ts).
  head: ({ params }) => ({ meta: [{ title: `${params.board} · Factory` }] }),
  component: BoardLayout,
});

function BoardLayout() {
  const { board } = Route.useParams();
  const { data: me } = useSuspenseQuery(q.me());
  if (!me) return <NoProfile />;
  return (
    <>
      <LiveUpdates board={board} />
      <AppShell board={board} me={me} />
    </>
  );
}
