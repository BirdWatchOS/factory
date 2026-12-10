// Cloud accounts (owners only): the Google Cloud projects code servers are made in. Owners prepare
// them ahead of time, so a member who opens this address sees a note instead of the list.
import { createFileRoute } from "@tanstack/react-router";
import { LockIcon } from "lucide-react";

import { q, throwRouteError, useMe } from "~/data/queries";
import { CloudAccountsSection } from "~/features/settings/cloud-accounts-section";
import { settingsQ } from "~/features/settings/queries";
import { SettingsEmpty, SettingsSection } from "~/features/settings/settings-section";

export const Route = createFileRoute("/_authed/board/$board/settings/cloud-accounts")({
  loader: async ({ context: { queryClient } }) => {
    try {
      const me = await queryClient.ensureQueryData(q.me());
      if (me?.role === "owner") await queryClient.ensureQueryData(settingsQ.cloudAccounts());
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Cloud accounts · Settings · Factory" }] }),
  component: CloudAccountsPage,
});

function CloudAccountsPage() {
  const me = useMe();
  if (me.role !== "owner") {
    return (
      <SettingsSection title="Cloud accounts">
        <SettingsEmpty
          description="Owners set up the Google Cloud accounts that code servers are created in. Add your server in Servers."
          icon={LockIcon}
          title="Only owners manage cloud accounts"
        />
      </SettingsSection>
    );
  }
  return <CloudAccountsSection />;
}
