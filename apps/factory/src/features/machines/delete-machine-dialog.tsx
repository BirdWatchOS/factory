// Deletes a machine once its name is typed. The machine provider deletes the machine and its disk:
// every workspace on it and its subscription login. Refused while chat turns run on it.
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { CircleAlertIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { DestructiveButton } from "~/components/destructive-button";
import { FormField } from "~/features/auth/form-field";
import type { MachineView } from "~/harness/machine-api-types";

import { machineErrorText } from "./api";
import { DELETE_WARNING, runnersOn, STOP_BLOCKED } from "./machine-state";
import { useDeleteMachine } from "./queries";

/** `machine` null keeps the dialog closed. */
export function DeleteMachineDialog({
  machine,
  onOpenChange,
}: {
  machine: MachineView | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={machine !== null}>
      {machine ? (
        <DeleteForm key={machine.machineId} machine={machine} onDone={() => onOpenChange(false)} />
      ) : null}
    </Dialog>
  );
}

function DeleteForm({ machine, onDone }: { machine: MachineView; onDone: () => void }) {
  const remove = useDeleteMachine();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = runnersOn(machine) > 0;
  const confirmed = typed.trim() === machine.name;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (remove.isPending || busy || !confirmed) return;
    setError(null);
    try {
      await remove.mutateAsync({ machineId: machine.machineId, name: typed.trim() });
      onDone();
    } catch (cause) {
      setError(machineErrorText(cause));
    }
  }

  return (
    <DialogPopup className="max-w-md" closeButtonSize="icon-sm">
      <form className="contents" noValidate onSubmit={(event) => void submit(event)}>
        <DialogHeader>
          <DialogTitle>Delete {machine.name}?</DialogTitle>
          <DialogDescription>{DELETE_WARNING}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <FormField
              id="delete-machine-name"
              label={
                <>
                  Type <span className="font-mono">{machine.name}</span> to confirm
                </>
              }
            >
              <Input
                autoComplete="off"
                // The dialog's one field takes the keyboard when it opens.
                autoFocus
                disabled={busy}
                id="delete-machine-name"
                onChange={(event) => {
                  setTyped(event.currentTarget.value);
                  setError(null);
                }}
                spellCheck={false}
                value={typed}
                size="default"
              />
            </FormField>
            {busy ? (
              <Alert variant="warning">
                <CircleAlertIcon />
                <AlertDescription>{STOP_BLOCKED}</AlertDescription>
              </Alert>
            ) : null}
            {error ? (
              <Alert role="alert" variant="error">
                <CircleAlertIcon />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose
            disabled={remove.isPending}
            render={<Button variant="outline" size="default" />}
          >
            Cancel
          </DialogClose>
          <DestructiveButton
            disabled={remove.isPending || busy || !confirmed}
            type="submit"
            size="default"
          >
            {remove.isPending ? <Spinner /> : null}
            Delete machine
          </DestructiveButton>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
