// Settings → Machines (D138): the machines the viewer may see, each with its state and actions, and
// Add machine for people with role owner. A machine is a real computer that runs its owner's
// sessions, many at once (D131, D132, D136). The list comes from GET /api/machines, polled.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { PlusIcon, ServerIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { RowSkeleton } from "~/components/row-skeleton";
import { useMe } from "~/data/queries";
import { SettingsEmpty, SettingsSection } from "~/features/settings/settings-section";

import { AddMachineDialog } from "./add-machine-dialog";
import { machineErrorText } from "./api";
import { MachineCard } from "./machine-card";
import { useMachines } from "./queries";

export function MachinesSection() {
  const me = useMe();
  const machines = useMachines();
  const [adding, setAdding] = useState(false);
  const data = machines.data;
  const canAdd = data !== undefined && data.setUp && data.canAdd;

  const addButton = (
    <Button onClick={() => setAdding(true)} size="compact">
      <PlusIcon aria-hidden="true" />
      Add machine
    </Button>
  );

  let content;
  if (data === undefined) {
    content = machines.isError ? (
      <SettingsEmpty
        description={machineErrorText(machines.error)}
        icon={TriangleAlertIcon}
        title="Couldn't load your machines"
      >
        <Button onClick={() => void machines.refetch()} size="compact" variant="outline">
          Try again
        </Button>
      </SettingsEmpty>
    ) : (
      <RowSkeleton count={2} label="Loading machines" />
    );
  } else if (!data.setUp) {
    content = <SettingsEmpty icon={ServerIcon} title="Machines are not set up on this server." />;
  } else if (data.machines.length === 0) {
    content = (
      <SettingsEmpty
        description={data.canAdd ? undefined : "Ask an owner to add a machine for you."}
        icon={ServerIcon}
        title="Run chats on a machine of your own."
      >
        {data.canAdd ? addButton : null}
      </SettingsEmpty>
    );
  } else {
    content = data.machines.map((machine) => (
      <MachineCard
        key={machine.machineId}
        machine={machine}
        mine={machine.owner === me.principal}
        showOwner={data.canAdd}
      />
    ));
  }

  return (
    <>
      <SettingsSection
        description="A machine is a computer that runs its owner's chats, many at once, and keeps their files. Only its owner's chats run on it."
        headerAction={canAdd && data.machines.length > 0 ? addButton : null}
        title="Machines"
      >
        {content}
      </SettingsSection>
      {canAdd ? (
        <AddMachineDialog
          machines={data.machines}
          me={me.principal}
          onOpenChange={setAdding}
          open={adding}
        />
      ) : null}
    </>
  );
}
