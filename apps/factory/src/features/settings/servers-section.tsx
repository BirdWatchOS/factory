// The Servers section: your code servers (everyone's for owners), live from Convex, with Open in
// Code, Start, Stop, Refresh and Delete where they apply, a confirmed delete, and "Add server".
// Adding is one click: the backend makes the machine from what the owners prepared (the oldest
// cloud account, the standard size and setup), and the new row shows its progress. A double-click
// adds one server, not two. With no cloud account yet, both Add server buttons are off and the
// empty list says why.
// "Open Code" and "Open in Code" leave the board for the app at /code: a full page load.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon, ServerIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { useMe } from "~/data/queries";

import { pairUrl } from "./code-servers";
import {
  useCreateServer,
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
  const owner = me.role === "owner";
  const { data: servers } = useSuspenseQuery(settingsQ.codeServers());
  const { data: accounts } = useSuspenseQuery(settingsQ.cloudAccounts());
  const create = useCreateServer();
  const start = useStartServer();
  const stop = useStopServer();
  const remove = useRemoveServer();
  const refresh = useRefreshServer();
  const pair = usePairServer();
  const [deleting, setDeleting] = useState<CodeServerRow | null>(null);
  // Servers are made in a cloud account the owners prepared. A server keeps its account (the
  // backend does not remove an account a server uses), so with none the list is empty too.
  const canAdd = accounts.length > 0;

  const add = () => {
    if (create.isPending) return;
    create.mutate(
      {},
      {
        onSuccess: () =>
          toastManager.add({
            type: "success",
            title: "Creating your server",
            description: "It is ready in about 4 minutes. This list shows how it goes.",
          }),
      },
    );
  };

  const addButton = (variant: "default" | "outline") => (
    <Button
      disabled={!canAdd || create.isPending}
      // Each click makes a real machine. The button turns back on as soon as the
      // create returns, which can be before the second click of a double-click, so only a first
      // click counts (detail is the click count: 2 on a double-click's second, 0 from a key).
      onClick={(event) => {
        if (event.detail <= 1) add();
      }}
      size="compact"
      variant={variant}
    >
      {create.isPending ? <Spinner /> : <PlusIcon aria-hidden="true" />}
      Add server
    </Button>
  );

  const notSetUp = owner ? (
    <>
      Factory is not set up for servers yet: an owner adds a cloud account first, in{" "}
      <Link
        className="font-medium text-foreground underline-offset-4 hover:underline"
        params={{ board }}
        replace
        to="/board/$board/settings/cloud-accounts"
      >
        Cloud accounts
      </Link>
      .
    </>
  ) : (
    "Factory is not set up for servers yet: an owner adds a cloud account first."
  );

  return (
    <>
      <SettingsSection
        description={
          // The size is the backend's default for a new server (codeServers.ts create): an
          // e2-standard-2 with a 100 GB disk.
          <>
            One click on Add server creates a Google Cloud machine (2 vCPU, 8 GB, 100 GB disk) with
            T3 Code's server, set up for you in about 4 minutes.
            {owner ? " As an owner, you also see everyone else's servers." : null}
          </>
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
            description={canAdd ? "Add one to run coding agents in Code." : notSetUp}
            icon={ServerIcon}
            title="No servers yet"
          >
            {addButton("default")}
          </SettingsEmpty>
        )}
      </SettingsSection>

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
