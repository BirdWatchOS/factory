"use client";
// Service keys (owners only): keys for CI and bots that act as service:<name>.
import { LockIcon } from "lucide-react";

import { useMe } from "~/data/queries";
import { SettingsEmpty, SettingsSection } from "~/features/settings/settings-section";
import { TokensSection } from "~/features/settings/tokens-section";

export function ServiceKeysPage() {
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
