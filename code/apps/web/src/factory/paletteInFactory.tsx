// Factory's entries in the command palette.
//
// Upstream's palette only leads to places in this app. These entries lead to Factory: its home,
// and its Servers page, where a server is added, started and signed in. Each one loads Factory's
// page with the browser, not with the router, because Factory is outside this app.

import { FactoryIcon, ServerIcon } from "lucide-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../components/CommandPalette.logic";
import { FACTORY_HOME_URL, FACTORY_SERVERS_URL } from "./openNote";

// GitHub's choice in Add project uses it.
export { githubSetupInFactory } from "./signInRules";

export function openServersInFactory(): void {
  window.location.assign(FACTORY_SERVERS_URL);
}

// For the palette's list of actions, after upstream's "Open settings".
export function factoryPaletteItems(): CommandPaletteActionItem[] {
  return [
    {
      kind: "action",
      value: "action:factory-home",
      searchTerms: ["factory", "board", "back", "home"],
      title: "Back to Factory",
      icon: <FactoryIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        window.location.assign(FACTORY_HOME_URL);
      },
    },
    {
      kind: "action",
      value: "action:factory-servers",
      searchTerms: ["factory", "servers", "sign in", "github", "claude", "codex", "projects"],
      title: "Open Servers in Factory",
      icon: <ServerIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        openServersInFactory();
      },
    },
  ];
}

// For Add project when no server here is connected, in place of upstream's entry to its
// Environments page. Factory's Servers page starts a stopped server or adds one, and its Open Code
// also switches on a server that this browser switched off. Never null today: the patch keeps
// upstream's entry behind it, so that it is easy to bring back.
export function connectInFactoryItem(): CommandPaletteActionItem | null {
  return {
    kind: "action",
    value: "action:add-project:connect-environment",
    searchTerms: ["connect", "environment", "server", "servers", "factory"],
    title: "Open Servers in Factory",
    description: "No server here is connected. Start or add one in Factory.",
    icon: <ServerIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      openServersInFactory();
    },
  };
}

// The same, for an Add project button that skips the palette's list. True when it went to
// Factory's Servers page, so upstream's Environments page is not opened. Always true today: the
// patch keeps upstream's way to that page behind it, so that it is easy to bring back.
export function openServersForNoServer(): boolean {
  openServersInFactory();
  return true;
}
