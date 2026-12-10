// The Cloud accounts section: the Google Cloud projects code servers are made in. Everyone sees
// them, to pick one for a new server; owners add a key and remove an account no server uses.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { CloudIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { useMe } from "~/data/queries";

import { AddCloudAccountDialog } from "./add-cloud-account-dialog";
import { CloudAccountsTable } from "./cloud-accounts-table";
import { useRemoveCloudAccount } from "./mutations";
import { type CloudAccountRow, settingsQ } from "./queries";
import { SETTINGS_TABLE, SettingsEmpty, SettingsSection } from "./settings-section";

export function CloudAccountsSection() {
  const me = useMe();
  const owner = me.role === "owner";
  const { data: accounts } = useSuspenseQuery(settingsQ.cloudAccounts());
  const remove = useRemoveCloudAccount();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CloudAccountRow | null>(null);

  const addButton = (variant: "default" | "outline") => (
    <Button onClick={() => setAdding(true)} size="compact" variant={variant}>
      <PlusIcon aria-hidden="true" />
      Add Google Cloud account
    </Button>
  );

  return (
    <>
      <SettingsSection
        description="Code servers are created in these Google Cloud projects. The key is stored encrypted and never shown again."
        groupClassName={accounts.length > 0 ? SETTINGS_TABLE.group : undefined}
        headerAction={owner && accounts.length > 0 ? addButton("outline") : undefined}
        title="Cloud accounts"
      >
        {accounts.length > 0 ? (
          <CloudAccountsTable accounts={accounts} {...(owner ? { onRemove: setRemoving } : {})} />
        ) : (
          <SettingsEmpty
            description={
              owner
                ? "Add a Google Cloud service account key so people can create servers."
                : "Ask an owner to add one, so you can create servers."
            }
            icon={CloudIcon}
            title="No cloud accounts yet"
          >
            {owner ? addButton("default") : null}
          </SettingsEmpty>
        )}
      </SettingsSection>

      {owner ? <AddCloudAccountDialog onOpenChange={setAdding} open={adding} /> : null}
      <ConfirmDialog
        confirmLabel="Remove account"
        description="Factory deletes its copy of the key. The key still works in Google Cloud until you delete it there."
        onConfirm={() => {
          if (removing) remove.mutate({ id: removing.id });
        }}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        open={removing !== null}
        title={removing ? `Remove ${removing.name}?` : "Remove the account?"}
      />
    </>
  );
}
