// The new chat's auth method menu, in the composer's footer: how Claude Code signs in to its
// model provider for the session's whole life. Shown only for a machine host; a sandbox always
// uses the API key. Subscription needs the machine's subscription login, made in Settings →
// Machines. Drawn like continue-limit-menu.tsx.
import type { AuthMethod } from "@birdwatch/factory-harness-provider";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "@tanstack/react-router";
import { KeyRoundIcon, LogInIcon } from "lucide-react";

import type { MachineView } from "~/harness/machine-api-types";

const TOOLTIP =
  "How Claude Code signs in to Anthropic: the API key set on the server, or your own Claude plan, signed in on your machine. It can't be changed later.";

/** What a person sees for an auth method. */
export function authMethodLabel(authMethod: AuthMethod): string {
  return authMethod === "subscription" ? "Subscription" : "API key";
}

/** The machine's subscription login is signed in, as its supervisor last reported. */
export function subscriptionReady(machine: MachineView): boolean {
  return machine.login?.loggedIn === true;
}

/** Picks the auth method for a chat on `machine`. Nothing shows on a sandbox. */
export function AuthMethodMenu({
  machine,
  value,
  onChange,
}: {
  /** The picked machine, or null for a sandbox. */
  machine: MachineView | null;
  value: AuthMethod;
  onChange: (authMethod: AuthMethod) => void;
}) {
  if (machine === null) return null;
  const ready = subscriptionReady(machine);
  return (
    <Menu>
      <SharedTooltipTrigger
        label={TOOLTIP}
        render={<MenuTrigger render={<Button size="xs" type="button" variant="ghost-muted" />} />}
      >
        <KeyRoundIcon aria-hidden="true" />
        {authMethodLabel(value)}
      </SharedTooltipTrigger>
      <MenuPopup align="start" className="w-72" side="top">
        <MenuGroup>
          <MenuGroupLabel>Auth method</MenuGroupLabel>
          <MenuRadioGroup
            onValueChange={(next: AuthMethod) => {
              if (next !== value) onChange(next);
            }}
            value={value}
          >
            <MenuRadioItem closeOnClick value="api_key">
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 flex-1 truncate">API key</span>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
            <MenuRadioItem closeOnClick disabled={!ready} value="subscription">
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 flex-1 truncate">Subscription</span>
                {ready ? null : <MenuItemDetail>Not signed in</MenuItemDetail>}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
        {ready ? null : (
          <>
            <MenuSeparator />
            <MenuItem render={<Link to="/settings/machines" />}>
              <LogInIcon aria-hidden="true" />
              Sign in on your machine in Settings → Machines
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
