// Account: who you are on the board, how Factory looks, your password, and signing out.
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { createFileRoute } from "@tanstack/react-router";
import { LogOutIcon } from "lucide-react";
import { useState } from "react";

import { Avatar } from "~/components/avatar";
import { q, throwRouteError, useMe } from "~/data/queries";
import { AppearanceTiles } from "~/features/settings/appearance-row";
import { ROLE_TEXT } from "~/features/settings/invite-dialog";
import { NameEditor } from "~/features/settings/name-editor";
import { PasswordForm } from "~/features/settings/password-form";
import { SettingsRow } from "~/features/settings/settings-row";
import { SettingsSection } from "~/features/settings/settings-section";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/_authed/board/$board/settings/account")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await queryClient.ensureQueryData(q.me());
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Account · Settings · Factory" }] }),
  component: AccountPage,
});

function SignOutButton() {
  const [pending, setPending] = useState(false);
  return (
    <Button
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await authClient.signOut().catch(() => undefined);
        window.location.assign("/sign-in");
      }}
      size="xs"
      variant="outline"
    >
      {pending ? <Spinner /> : <LogOutIcon aria-hidden="true" />}
      Sign out
    </Button>
  );
}

function AccountPage() {
  const me = useMe();
  return (
    <>
      <SettingsSection description="How people see you on the board." title="Profile">
        <SettingsRow
          control={
            <NameEditor
              avatar={<Avatar actor={me.actor} kind="person" size="md" />}
              name={me.name}
            />
          }
          description="Shown next to your messages and tasks."
          title="Name"
        />
        <SettingsRow
          control={<span className="text-sm">@{me.handle}</span>}
          description="People mention you with it, and your agents write as it."
          title="Handle"
        />
        <SettingsRow
          control={<span className="truncate text-sm">{me.email}</span>}
          description="You sign in with it, and invitations and reset links go to it."
          title="Email"
        />
        <SettingsRow
          control={
            <Badge variant={me.role === "owner" ? "info" : "secondary"}>
              {ROLE_TEXT[me.role].label}
            </Badge>
          }
          description={ROLE_TEXT[me.role].description}
          title="Role"
        />
      </SettingsSection>

      <SettingsSection title="Appearance">
        <SettingsRow
          description="Follow your system, or always use light or dark. Saved in this browser."
          title="Theme"
        >
          <AppearanceTiles />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        description="Changing it signs out every other browser signed in to your account."
        title="Password"
      >
        <SettingsRow title="Change password">
          <PasswordForm email={me.email} />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Session">
        <SettingsRow
          control={<SignOutButton />}
          description="Sign out of Factory in this browser."
          title="Sign out"
        />
      </SettingsSection>
    </>
  );
}
