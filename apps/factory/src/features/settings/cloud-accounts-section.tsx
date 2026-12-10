// The Cloud accounts section, for owners (the route shows members a note): the Google Cloud
// projects code servers are made in. Owners prepare them ahead of time: they add a key and remove
// an account no server uses. Add server always uses the oldest account, which the list marks and
// the add dialog names.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { CloudIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";

import { AddCloudAccountDialog } from "./add-cloud-account-dialog";
import { CloudAccountsTable } from "./cloud-accounts-table";
import { useRemoveCloudAccount } from "./mutations";
import { type CloudAccountRow, settingsQ } from "./queries";
import { SETTINGS_TABLE, SettingsEmpty, SettingsSection } from "./settings-section";

export function CloudAccountsSection() {
  const { data: accounts } = useSuspenseQuery(settingsQ.cloudAccounts());
  const remove = useRemoveCloudAccount();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CloudAccountRow | null>(null);
  // The list comes oldest first, and Add server uses the oldest (codeServers.ts create).
  const newServersIn = accounts[0] ?? null;

  const addButton = (variant: "default" | "outline") => (
    <Button onClick={() => setAdding(true)} size="compact" variant={variant}>
      <PlusIcon aria-hidden="true" />
      Add Google Cloud account
    </Button>
  );

  return (
    <>
      <SettingsSection
        description="Code servers are created in these Google Cloud projects. Add server always uses the oldest account, marked in the list; a newer one is used only once the older ones are removed. The key is stored encrypted and never shown again."
        groupClassName={accounts.length > 0 ? SETTINGS_TABLE.group : undefined}
        headerAction={accounts.length > 0 ? addButton("outline") : undefined}
        title="Cloud accounts"
      >
        {accounts.length > 0 ? (
          <CloudAccountsTable
            accounts={accounts}
            newServersId={newServersIn?.id ?? null}
            onRemove={setRemoving}
          />
        ) : (
          <SettingsEmpty
            description="Add a Google Cloud service account key so people can add servers."
            icon={CloudIcon}
            title="No cloud accounts yet"
          >
            {addButton("default")}
          </SettingsEmpty>
        )}
      </SettingsSection>

      <AddCloudAccountDialog
        newServersIn={newServersIn?.name ?? null}
        onOpenChange={setAdding}
        open={adding}
      />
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
