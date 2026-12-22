// The avatar button in the sidebar's footer: who you are, the appearance choice, the keyboard
// shortcuts, and Sign out.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (the account menu in the footer).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { KeyboardIcon, LogOutIcon } from "lucide-react";

import { IdentityBadge } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { authClient } from "~/lib/auth-client";
import type { Theme } from "~/lib/session";
import { useAppearance } from "~/lib/theme";

import { useShell } from "../shell-context";
import { THEME_CHOICES } from "../theme-choice";

async function signOut() {
  await authClient.signOut();
  window.location.assign("/sign-in");
}

export function UserMenu() {
  const { me, openShortcuts } = useShell();
  const { theme, setTheme } = useAppearance();
  return (
    <Menu>
      <SharedTooltipTrigger
        label="Your account"
        render={<span className="flex shrink-0" />}
        side="top"
      >
        <MenuTrigger
          aria-label="Your account"
          render={<Button variant="ghost" size="icon-sm-pill" />}
        >
          <Avatar actor={me.actor} displayName={me.name} size="sm" />
        </MenuTrigger>
      </SharedTooltipTrigger>
      <MenuPopup align="end" className="w-64" side="top">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <Avatar actor={me.actor} displayName={me.name} size="md" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-foreground text-sm">{me.name}</div>
            <div className="truncate text-muted-foreground text-xs">@{me.handle}</div>
          </div>
          <IdentityBadge>{me.role === "owner" ? "Owner" : "Member"}</IdentityBadge>
        </div>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>Appearance</MenuGroupLabel>
          <MenuRadioGroup onValueChange={(value) => setTheme(value as Theme)} value={theme}>
            {THEME_CHOICES.map((choice) => (
              <MenuRadioItem key={choice.value} value={choice.value}>
                <span className="flex min-w-0 items-center gap-2">
                  <choice.icon aria-hidden className="size-4 text-muted-foreground" />
                  <span className="min-w-0 flex-1">{choice.label}</span>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem onClick={openShortcuts}>
          <KeyboardIcon />
          Keyboard shortcuts
          <MenuShortcut>?</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem onClick={() => void signOut()}>
          <LogOutIcon />
          Sign out
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
