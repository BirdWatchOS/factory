// The board layout: loads the signed-in person, the sidebar and the board list, then renders
// the app shell (shell/app-shell.tsx) around the board's pages. ?thread= and ?message= open a
// thread in the right panel on any board page.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { q, throwRouteError } from "~/data/queries";
import { authClient } from "~/lib/auth-client";
import { AppShell } from "~/shell/app-shell";

export interface BoardSearch {
  /** The open thread or task, by message number. */
  thread?: number;
  /** A reply to scroll to inside the open thread. */
  message?: number;
}

/** "12", "#12" and 12 are message 12; anything else is dropped. */
function messageNumber(value: unknown): number | undefined {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.replace(/^#/, ""))
        : Number.NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export const Route = createFileRoute("/_authed/board/$board")({
  validateSearch: (search: Record<string, unknown>): BoardSearch => {
    const out: BoardSearch = {};
    const thread = messageNumber(search.thread);
    const message = messageNumber(search.message);
    if (thread) out.thread = thread;
    if (message) out.message = message;
    return out;
  },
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
  return <AppShell board={board} me={me} />;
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
