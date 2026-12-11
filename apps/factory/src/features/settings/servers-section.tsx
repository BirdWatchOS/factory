// The Servers section: your own code servers as cards, live from Convex, each with its sign-ins
// and projects (server-card.tsx), and "Add server". Owners also see other people's servers, in a
// table under their own. Start, Stop, Refresh and Delete show where they apply, and a delete is
// confirmed.
// Adding is one click: the backend makes the machine from what the owners prepared (the oldest
// cloud account, the standard size and setup), and the new card shows its progress. A double-click
// adds one server, not two. With no cloud account yet, both Add server buttons are off and the
// empty list says why.
// Open Code is on each server's card: it connects this browser to that server. The plain link to the
// app at /code is Code in the sidebar. Deleting one of your own servers leaves a note for T3 Code,
// which removes the server from this browser's saved servers on its next page. The list of your own
// servers is left for T3 Code too, so that it knows which servers Factory made.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { type QueryClient, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon, ServerIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { useMe } from "~/data/queries";

import { deleteServer, noteOwnServers } from "./code-servers";
import {
  useCreateServer,
  useRefreshServer,
  useRemoveServer,
  useStartServer,
  useStopServer,
} from "./mutations";
import { type CodeServerRow, type ServerRead, settingsQ } from "./queries";
import { ServerCard } from "./server-card";
import { SETTINGS_TABLE, SettingsEmpty, SettingsSection } from "./settings-section";
import { type ServerRowActions, ServersTable } from "./servers-table";

/**
 * T3 Code's id for a server, when its card has read the server's state. Read it before a delete:
 * the card drops the state once the server is no longer Ready.
 */
function environmentIdOf(queryClient: QueryClient, server: CodeServerRow): string | null {
  const read = queryClient.getQueryData<ServerRead>(settingsQ.serverState(server.id).queryKey);
  return read?.state?.environmentId ?? null;
}

export function ServersSection({ board }: { board: string }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const owner = me.role === "owner";
  const { data: servers } = useSuspenseQuery(settingsQ.codeServers());
  const { data: accounts } = useSuspenseQuery(settingsQ.cloudAccounts());
  const create = useCreateServer();
  const start = useStartServer();
  const stop = useStopServer();
  const remove = useRemoveServer();
  const refresh = useRefreshServer();
  const [deleting, setDeleting] = useState<CodeServerRow | null>(null);
  useEffect(() => {
    noteOwnServers(() => window.localStorage, servers);
  }, [servers]);
  const mine = servers.filter((server) => server.mine);
  // Only owners are sent other people's servers.
  const others = servers.filter((server) => !server.mine);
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

  const actions: ServerRowActions = {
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
    refreshingId: refresh.isPending ? (refresh.variables?.id ?? null) : null,
  };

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
        headerAction={addButton("outline")}
        title="Servers"
        // Each card is its own group; the empty state sits in one.
        variant={mine.length > 0 ? "plain" : "grouped"}
      >
        {mine.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {mine.map((server) => (
              <ServerCard actions={actions} key={server.id} server={server} />
            ))}
          </ul>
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

      {others.length > 0 ? (
        <SettingsSection groupClassName={SETTINGS_TABLE.group} title="Other people's servers">
          <ServersTable actions={actions} servers={others} />
        </SettingsSection>
      ) : null}

      <ConfirmDialog
        confirmLabel="Delete server"
        description="The machine, its disk and everything on it that was not pushed are deleted. This cannot be undone."
        onConfirm={() => {
          if (!deleting) return;
          const server = deleting;
          deleteServer(server, {
            environmentId: () => environmentIdOf(queryClient, server),
            remove: (onSuccess) => remove.mutate({ id: server.id }, { onSuccess }),
            storage: () => window.localStorage,
          });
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
