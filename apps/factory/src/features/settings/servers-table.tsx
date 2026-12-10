// Code servers as a table: the name (and the owner's handle on someone else's server) with the
// progress or error line, the status, the size, zone and cloud account, and the actions that
// apply. "Open in Code" or "Start" shows as a button; Stop, Refresh and Delete are in a menu. In
// a narrow window the size, zone and account fold under the name, and on a phone each server is
// a card (SETTINGS_TABLE).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/table";
import {
  MoreHorizontalIcon,
  PlayIcon,
  RefreshCwIcon,
  SquareArrowOutUpRightIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";

import { Chip } from "~/components/chip";
import { actorParts } from "~/lib/board";

import { serverActions, sizeText, STATUS_BADGE } from "./code-servers";
import type { CodeServerRow } from "./queries";
import { SETTINGS_TABLE } from "./settings-section";

export interface ServerRowActions {
  onOpen: (server: CodeServerRow) => void;
  onStart: (server: CodeServerRow) => void;
  onStop: (server: CodeServerRow) => void;
  onRefresh: (server: CodeServerRow) => void;
  onDelete: (server: CodeServerRow) => void;
  /** The server being paired with Code, for its spinner. */
  openingId: string | null;
  /** The server being checked with Google Cloud, for its spinner. */
  refreshingId: string | null;
}

function StatusChip({ server }: { server: CodeServerRow }) {
  const badge = STATUS_BADGE[server.status];
  return (
    <Chip tone={badge.tone}>
      {badge.busy ? <Spinner size="xs" /> : null}
      {badge.label}
    </Chip>
  );
}

function RowActions({ server, actions }: { server: CodeServerRow; actions: ServerRowActions }) {
  const can = serverActions(server);
  const opening = actions.openingId === server.id;
  const refreshing = actions.refreshingId === server.id;
  const menu = can.stop || can.refresh || can.remove;
  return (
    <div className="flex items-center justify-end gap-1">
      {can.open ? (
        <Button
          aria-label={`Open ${server.name} in Code`}
          disabled={opening}
          onClick={() => actions.onOpen(server)}
          size="compact"
          variant="outline"
        >
          {opening ? <Spinner /> : <SquareArrowOutUpRightIcon aria-hidden="true" />}
          Open in Code
        </Button>
      ) : null}
      {can.start ? (
        <Button
          aria-label={`Start ${server.name}`}
          onClick={() => actions.onStart(server)}
          size="compact"
          variant="outline"
        >
          <PlayIcon aria-hidden="true" />
          Start
        </Button>
      ) : null}
      {menu ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                aria-label={`More actions for ${server.name}`}
                size="icon-sm"
                variant="ghost-muted"
              />
            }
          >
            {refreshing ? <Spinner /> : <MoreHorizontalIcon aria-hidden="true" />}
          </MenuTrigger>
          <MenuPopup align="end">
            {can.stop ? (
              <MenuItem onClick={() => actions.onStop(server)}>
                <SquareIcon aria-hidden="true" />
                Stop
              </MenuItem>
            ) : null}
            {can.refresh ? (
              <MenuItem disabled={refreshing} onClick={() => actions.onRefresh(server)}>
                <RefreshCwIcon aria-hidden="true" />
                Refresh
              </MenuItem>
            ) : null}
            {can.remove ? (
              <MenuItem onClick={() => actions.onDelete(server)} variant="destructive">
                <Trash2Icon aria-hidden="true" />
                Delete
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

export function ServersTable({
  servers,
  actions,
}: {
  servers: readonly CodeServerRow[];
  actions: ServerRowActions;
}) {
  return (
    <div className={SETTINGS_TABLE.container}>
      <Table className={SETTINGS_TABLE.table}>
        <TableHeader className={SETTINGS_TABLE.header}>
          <TableRow>
            <TableHead>Server</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Size</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Zone</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Cloud account</TableHead>
            <TableHead className={SETTINGS_TABLE.actions}>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={SETTINGS_TABLE.body}>
          {servers.map((server) => {
            const size = sizeText(server.machineType, server.diskGb);
            return (
              <TableRow className={SETTINGS_TABLE.row} key={server.id}>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.main, "max-w-72")}>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium text-foreground text-sm">
                      {server.name}
                    </span>
                    {server.mine ? null : (
                      <span className="truncate text-muted-foreground">
                        @{actorParts(server.owner).name}
                      </span>
                    )}
                  </div>
                  {server.message ? (
                    <p
                      className={cn(
                        "whitespace-normal break-words",
                        server.status === "error"
                          ? "text-destructive-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {server.message}
                    </p>
                  ) : null}
                  <span
                    className={cn("block truncate text-muted-foreground", SETTINGS_TABLE.folded)}
                  >
                    {size} · {server.zone} · {server.cloudAccount}
                  </span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                  <div className={SETTINGS_TABLE.lineContent}>
                    <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                      Status
                    </span>
                    <StatusChip server={server} />
                  </div>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  <span className="text-muted-foreground">{size}</span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  <span className="text-muted-foreground">{server.zone}</span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide, "max-w-40")}>
                  <span className="block truncate text-muted-foreground">
                    {server.cloudAccount}
                  </span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.actions)}>
                  <RowActions actions={actions} server={server} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
