// The board layout: loads the signed-in person, the sidebar and the board list, then renders
// the app shell (shell/app-shell.tsx) around the board's pages. ?task= or ?thread= opens a
// panel on any board page; ?message= highlights a reply. ?thread= also accepts tasks.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { LiveUpdates } from "~/data/live-updates";
import { q, throwRouteError } from "~/data/queries";
import { validateBoardSearch } from "~/lib/board-search";
import { authClient } from "~/lib/auth-client";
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

async function signOut() {
  await authClient.signOut();
  window.location.assign("/sign-in");
}

function NoProfile() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center" id="main" tabIndex={-1}>
      <div className="max-w-sm space-y-3">
        <h1 className="font-semibold text-lg">No Factory profile</h1>
        <p className="text-muted-foreground text-sm">
          You are signed in, but an owner has not added you to Factory yet.
        </p>
        <Button onClick={() => void signOut()} variant="outline">
          Sign out
        </Button>
      </div>
    </main>
  );
}
