// Service keys (owners only): keys for CI and bots that act as service:<name>.
import { createFileRoute } from "@tanstack/react-router";
import { LockIcon } from "lucide-react";

import { q, throwRouteError, useMe } from "~/data/queries";
import { settingsQ } from "~/features/settings/queries";
import { SettingsEmpty, SettingsSection } from "~/features/settings/settings-section";
import { TokensSection } from "~/features/settings/tokens-section";

export const Route = createFileRoute("/_authed/board/$board/settings/service-keys")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await Promise.all([
        queryClient.ensureQueryData(q.me()),
        queryClient.ensureQueryData(settingsQ.tokens()),
      ]);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Service keys · Settings · Factory" }] }),
  component: ServiceKeysPage,
});

function ServiceKeysPage() {
  const me = useMe();
  if (me.role !== "owner") {
    return (
      <SettingsSection title="Service keys">
        <SettingsEmpty
          description="Ask a board owner to make a service key for your CI or bot."
          icon={LockIcon}
          title="Only owners manage service keys"
        />
      </SettingsSection>
    );
  }
  return <TokensSection kind="service" />;
}
