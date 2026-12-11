// Points T3's Settings to Factory's Servers page, where Factory already covers what a page here
// would do.
//
// In Factory, each person's server is made, signed in, given projects, started and stopped on
// Factory's Servers page. So Settings links there from its header, Projects sends people there to
// add a project, an empty Environments page sends people there, and a server that Factory made is
// updated there by a stop and a start. Everything else in Settings stays upstream's.

import type { EnvironmentId } from "@t3tools/contracts";
import { CircleArrowUpIcon, FactoryIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { EmptyContent } from "../components/ui/empty";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { OpenServersButton } from "./backToFactory";
import { FACTORY_SERVERS_URL } from "./openNote";
import { isOwnServer, OWN_SERVERS_KEY } from "./ownServers";
import { savedServers } from "./savedServers";

type ButtonLook = Pick<ComponentProps<typeof Button>, "variant" | "size" | "className">;

// For the Settings header, next to Close. On a phone only the icon shows.
export function FactorySettingsHeaderLink() {
  return (
    // A plain link, not the router's: Factory is outside this app.
    <Button size="xs" variant="ghost" render={<a href={FACTORY_SERVERS_URL} />}>
      <FactoryIcon className="size-3.5" />
      <span className="max-sm:sr-only">Open Servers in Factory</span>
    </Button>
  );
}

// Projects are GitHub repos that Factory clones onto a person's server, so Projects settings
// sends people to Factory to add one, in place of upstream's import from the agents' history.
// Set it to false to bring upstream's import row back.
export const FACTORY_ADDS_PROJECTS: boolean = true;

// For Projects settings, in place of upstream's "Import projects and their threads" row.
export function AddProjectsInFactoryRow() {
  return (
    <div className="shrink-0 border-b border-border/60 px-6 py-3">
      <SettingsRow
        title="Add projects"
        description="Factory clones GitHub repos onto your server and adds them here. Use Add project on your server's card."
        control={
          // A plain link, not the router's: Factory is outside this app.
          <Button size="sm" variant="outline" render={<a href={FACTORY_SERVERS_URL} />}>
            Open Servers in Factory
          </Button>
        }
      />
    </div>
  );
}

// For the empty list of servers on Environments, in place of upstream's advice to press
// "Add environment". Factory's Open Code and New session connect this browser to a server.
export function OpenServersEmptyContent() {
  return (
    <EmptyContent>
      <OpenServersButton size="sm" variant="outline" />
    </EmptyContent>
  );
}

// Whether Factory made this saved server: its address is on the list of the person's servers that
// Factory's Servers page leaves in this browser (ownServers.ts). Without the list, as in a browser
// that never opened that page, upstream's update button stays.
export function madeByFactory(environmentId: EnvironmentId): boolean {
  let list: string | null;
  try {
    list = localStorage.getItem(OWN_SERVERS_KEY);
  } catch {
    return false;
  }
  const server = savedServers(appAtomRegistry.get(environmentCatalog.catalogValueAtom)).find(
    (saved) => saved.environmentId === environmentId,
  );
  return server !== undefined && isOwnServer(list, server.addresses);
}

// For a server that Factory made (madeByFactory), in place of upstream's update button. Such a
// server cannot update itself, and upstream's command would run another copy of T3 Code. Each
// start on Factory's Servers page runs the server's newest T3 Code instead.
export function UpdateInFactory({
  serverLabel,
  appearance = "button",
  variant = "outline",
  size = "xs",
  className,
}: ButtonLook & {
  readonly serverLabel: string;
  readonly appearance?: "button" | "icon" | undefined;
}) {
  const advice = `Stop and start ${serverLabel} on Factory's Servers page to update it. Sessions running on it will stop.`;
  const icon = appearance === "icon";
  return (
    <SharedTooltipTrigger
      render={
        // A plain link, not the router's: Factory is outside this app.
        <Button
          size={icon ? "icon-xs" : size}
          variant={icon ? "ghost-muted" : variant}
          className={className}
          aria-label={icon ? advice : undefined}
          render={<a href={FACTORY_SERVERS_URL} />}
        />
      }
      label={advice}
    >
      {icon ? <CircleArrowUpIcon className="size-3.5" /> : "Open Servers in Factory"}
    </SharedTooltipTrigger>
  );
}
