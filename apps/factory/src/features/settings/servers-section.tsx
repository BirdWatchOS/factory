// The Servers section: your code servers (everyone's for owners), live from Convex, with Open in
// Code, Start, Stop, Refresh and Delete where they apply, a confirmed delete, and "Add server".
// "Open Code" and "Open in Code" leave the board for the app at /code: a full page load.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { PlusIcon, ServerIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { useMe } from "~/data/queries";

import { AddServerDialog } from "./add-server-dialog";
import { pairUrl } from "./code-servers";
import {
  usePairServer,
  useRefreshServer,
  useRemoveServer,
  useStartServer,
  useStopServer,
} from "./mutations";
import { type CodeServerRow, settingsQ } from "./queries";
import { SETTINGS_TABLE, SettingsEmpty, SettingsSection } from "./settings-section";
import { ServersTable } from "./servers-table";

export function ServersSection({ board }: { board: string }) {
  const me = useMe();
  const { data: servers } = useSuspenseQuery(settingsQ.codeServers());
  const start = useStartServer();
  const stop = useStopServer();
  const remove = useRemoveServer();
  const refresh = useRefreshServer();
  const pair = usePairServer();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<CodeServerRow | null>(null);

  const addButton = (variant: "default" | "outline") => (
    <Button onClick={() => setAdding(true)} size="compact" variant={variant}>
      <PlusIcon aria-hidden="true" />
      Add server
    </Button>
  );

  return (
    <>
      <SettingsSection
        description={
          me.role === "owner"
            ? "Servers run T3 Code's server and your coding agents. Open them in Code. As an owner, you also see everyone else's."
            : "Servers run T3 Code's server and your coding agents. Open them in Code."
        }
        groupClassName={servers.length > 0 ? SETTINGS_TABLE.group : undefined}
        headerAction={
          <>
            <Button render={<a href="/code/" />} size="compact" variant="outline">
              <SquareArrowOutUpRightIcon aria-hidden="true" />
              Open Code
            </Button>
            {addButton("outline")}
          </>
        }
        title="Servers"
      >
        {servers.length > 0 ? (
          <ServersTable
            actions={{
              onOpen: (server) =>
                pair.mutate(
                  { id: server.id },
                  { onSuccess: (paired) => window.location.assign(pairUrl(paired)) },
                ),
              onStart: (server) => start.mutate({ id: server.id }),
              onStop: (server) => stop.mutate({ id: server.id }),
              onRefresh: (server) =>
                refresh.mutate(
                  { id: server.id },
                  {
                    onSuccess: () =>
                      toastManager.add({
                        type: "success",
                        title: `Checked ${server.name}`,
                        description: "Its status now follows the machine in Google Cloud.",
                      }),
                  },
                ),
              onDelete: setDeleting,
              openingId: pair.isPending ? (pair.variables?.id ?? null) : null,
              refreshingId: refresh.isPending ? (refresh.variables?.id ?? null) : null,
            }}
            servers={servers}
          />
        ) : (
          <SettingsEmpty
            description="Add one to run coding agents in Code. Setup takes about 5 minutes."
            icon={ServerIcon}
            title="No servers yet"
          >
            {addButton("default")}
          </SettingsEmpty>
        )}
      </SettingsSection>

      <AddServerDialog board={board} onOpenChange={setAdding} open={adding} />
      <ConfirmDialog
        confirmLabel="Delete server"
        description="The machine, its disk and everything on it that was not pushed are deleted. This cannot be undone."
        onConfirm={() => {
          if (deleting) remove.mutate({ id: deleting.id });
        }}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        open={deleting !== null}
        title={deleting ? `Delete ${deleting.name}?` : "Delete the server?"}
      />
    </>
  );
}
