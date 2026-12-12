// The home page for a browser whose saved servers have no projects yet.
//
// Upstream asks "What should we work on?" here and offers its own Add project. In Factory, a
// project is a GitHub repo that a server's card in Factory clones, and New session on that card
// opens it here. So this screen sends the person to Factory's Servers page first. Upstream's own
// choices stay as quieter buttons: Add project can add a folder that is already on the server, or
// a repo outside GitHub. Whether to drop "Start without a project" is still open (O57).
//
// The home page shows this only when no server saved in this browser has a project, so it names
// no server.

import { MessageSquareDashedIcon, PlusIcon } from "lucide-react";

import { openCommandPalette } from "../commandPaletteBus";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { useScratchProject } from "../hooks/useScratchProject";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "../state/environments";
import { FACTORY_SERVERS_URL } from "./openNote";

export function FactoryNoProjects() {
  // As upstream's NoProjectsHero: the server that a session with no project would run on.
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const scratchTargetEnvironmentId = scratchEnvironmentId(primaryEnvironmentId);

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, "Home")}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <Empty size="hero" className="flex-1">
          <div className="w-full max-w-lg px-8 py-12">
            <EmptyHeader className="max-w-none">
              <EmptyTitle>No projects yet</EmptyTitle>
              <EmptyDescription>
                Add a GitHub repo on a server's card in Factory. When its clone is done, press New
                session there and it opens here.
              </EmptyDescription>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {/* A plain link, not the router's: Factory is outside this app. */}
                <Button size="sm" render={<a href={FACTORY_SERVERS_URL} />}>
                  Open Servers in Factory
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openCommandPalette({ open: "add-project" })}
                >
                  <PlusIcon className="size-4" />
                  Add project
                </Button>
                {scratchTargetEnvironmentId === null ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void startScratchThread(scratchTargetEnvironmentId)}
                  >
                    <MessageSquareDashedIcon className="size-4" />
                    Start without a project
                  </Button>
                )}
              </div>
            </EmptyHeader>
          </div>
        </Empty>
      </div>
    </SidebarInset>
  );
}
