// The avatar button in the sidebar's footer: who you are, the appearance choice, the keyboard
// shortcuts, and Sign out.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (the account menu in the footer).
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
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
import { KeyboardIcon, LogOutIcon } from "lucide-react";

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
      <MenuTrigger
        aria-label="Your account"
        render={
          <button
            className="flex size-8 shrink-0 items-center justify-center rounded-full outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-sidebar-row-hover"
            type="button"
          />
        }
      >
        <Avatar actor={me.actor} size="sm" />
      </MenuTrigger>
      <MenuPopup align="end" className="w-64" side="top">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <Avatar actor={me.actor} size="md" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-foreground text-sm">{me.name}</div>
            <div className="truncate text-muted-foreground text-xs">@{me.handle}</div>
          </div>
          <Badge variant="secondary">{me.role === "owner" ? "Owner" : "Member"}</Badge>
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
