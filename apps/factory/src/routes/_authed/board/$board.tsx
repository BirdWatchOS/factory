import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { MenuIcon } from "lucide-react";
import { useState } from "react";

import { PromptDialog, type PromptRequest } from "~/components/board/prompt-dialog";
import { Sidebar } from "~/components/board/sidebar";
import { ThreadPanel } from "~/components/board/thread-panel";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export interface BoardSearch {
  /** The open thread or task, by message number. */
  thread?: number;
  /** A reply to scroll to inside the open thread. */
  message?: number;
}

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
  component: BoardLayout,
});

function BoardLayout() {
  const { board } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const me = useQuery(api.board.me, {});
  const [prompt, setPrompt] = useState<PromptRequest | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  if (me === undefined) {
    return (
      <div className="flex h-dvh">
        <div className="w-64 space-y-3 border-e bg-sidebar p-4">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-36" />
        </div>
        <div className="flex-1 space-y-3 p-6">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    );
  }
  if (me === null) {
    return (
      <main className="grid min-h-dvh place-items-center p-6 text-center">
        <div className="max-w-sm space-y-3">
          <h1 className="font-semibold text-lg">No Factory profile</h1>
          <p className="text-muted-foreground text-sm">
            You are signed in, but an owner has not added you to Factory yet.
          </p>
          <Button
            variant="outline"
            onClick={async () => {
              await authClient.signOut();
              window.location.assign("/sign-in");
            }}
          >
            Sign out
          </Button>
        </div>
      </main>
    );
  }

  const closeThread = () =>
    void navigate({ search: (prev) => ({ ...prev, thread: undefined, message: undefined }) });

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar board={board} me={me} onPrompt={setPrompt} className="max-md:hidden" />
      {menuOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <Sidebar board={board} me={me} onPrompt={setPrompt} className="shadow-xl" />
          <button
            type="button"
            aria-label="Close menu"
            className="flex-1 bg-black/30"
            onClick={() => setMenuOpen(false)}
          />
        </div>
      ) : null}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center border-b px-2 md:hidden">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Menu"
            onClick={() => setMenuOpen(true)}
          >
            <MenuIcon />
          </Button>
          <span className="font-semibold text-sm">{board}</span>
        </div>
        <div className="min-h-0 flex-1">
          <Outlet />
        </div>
      </main>
      {search.thread ? (
        <div className="max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:flex max-lg:bg-black/20">
          <ThreadPanel
            key={search.thread}
            board={board}
            id={String(search.thread)}
            {...(search.message ? { highlight: String(search.message) } : {})}
            me={me}
            onClose={closeThread}
          />
        </div>
      ) : null}
      <PromptDialog request={prompt} onClose={() => setPrompt(null)} />
    </div>
  );
}
