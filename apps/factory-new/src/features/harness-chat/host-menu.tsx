// The new chat's host menu, in the composer's footer: where the session's runner runs for the
// session's whole life (D131). Sandbox, or one of the person's own machines (D136), each with a
// word for its power state. Hidden when the server has no machines set up or the person has no
// machine. Drawn like continue-limit-menu.tsx.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { queryOptions } from "@tanstack/react-query";
import { BoxIcon, ServerIcon } from "lucide-react";

import type { HostRef } from "~/harness/hosts";
import type { MachinesResponse, MachineView } from "~/harness/machine-api-types";

import { ChatApiError, chatApi } from "./api";

/** How often the open new chat reads the machines again, so the power words stay fresh. */
const MACHINES_POLL_MS = 30_000;

const TOOLTIP =
  "Where Claude Code runs this chat: a sandbox of its own, or your machine. It can't be changed later.";

/** The radio value of the sandbox. Machine IDs are UUIDs, so they never equal it. */
const SANDBOX = "sandbox";

export const chatMachinesKey = ["harness-chat", "machines"] as const;

function isFinal(error: unknown): boolean {
  return error instanceof ChatApiError && error.status >= 400 && error.status < 500;
}

/** GET /api/machines for /chat. A failed read leaves only the sandbox. */
export function chatMachinesQuery() {
  return queryOptions({
    queryKey: chatMachinesKey,
    queryFn: ({ signal }) => chatApi.machines(signal),
    staleTime: 10_000,
    retry: (count, error) => !isFinal(error) && count < 2,
    refetchInterval: (query) => (isFinal(query.state.error) ? false : MACHINES_POLL_MS),
  });
}

/**
 * The machines a new chat may run on: the person's own machines that are not deleted, when the
 * server has machines set up. A role owner's list holds other people's machines too.
 */
export function ownMachines(
  list: MachinesResponse | undefined,
  principal: string | null,
): MachineView[] {
  if (!list?.setUp || principal === null) return [];
  return list.machines.filter(
    (machine) => machine.owner === principal && machine.deletedAt === null,
  );
}

/** A short word for a machine's power state. A stopped machine starts when a chat turn needs it. */
export function powerWord(power: MachineView["power"]): string {
  switch (power) {
    case "running":
      return "Running";
    case "starting":
      return "Starting";
    case "stopping":
      return "Stopping";
    case "other":
      return "Unavailable";
    case "absent":
    case "stopped":
      return "Stopped";
  }
}

/** Picks the new chat's host: Sandbox or one of `machines`. Nothing shows without a machine. */
export function HostMenu({
  machines,
  value,
  onChange,
}: {
  /** The person's own machines (ownMachines). */
  machines: readonly MachineView[];
  value: HostRef;
  onChange: (host: HostRef) => void;
}) {
  if (machines.length === 0) return null;
  const picked =
    value.kind === "machine"
      ? (machines.find((machine) => machine.machineId === value.machineId) ?? null)
      : null;
  const selected = picked?.machineId ?? SANDBOX;
  return (
    <Menu>
      <SharedTooltipTrigger
        label={TOOLTIP}
        render={<MenuTrigger render={<Button size="xs" type="button" variant="ghost-muted" />} />}
      >
        {picked ? <ServerIcon aria-hidden="true" /> : <BoxIcon aria-hidden="true" />}
        <span className="max-w-40 truncate">{picked?.name ?? "Sandbox"}</span>
      </SharedTooltipTrigger>
      <MenuPopup align="start" className="w-64" side="top">
        <MenuGroup>
          <MenuGroupLabel>Runs on</MenuGroupLabel>
          <MenuRadioGroup
            onValueChange={(next: string) => {
              if (next === selected) return;
              onChange(
                next === SANDBOX ? { kind: "sandbox" } : { kind: "machine", machineId: next },
              );
            }}
            value={selected}
          >
            <MenuRadioItem closeOnClick value={SANDBOX}>
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 flex-1 truncate">Sandbox</span>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
            {machines.map((machine) => (
              <MenuRadioItem closeOnClick key={machine.machineId} value={machine.machineId}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{machine.name}</span>
                  <MenuItemDetail>{powerWord(machine.power)}</MenuItemDetail>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
