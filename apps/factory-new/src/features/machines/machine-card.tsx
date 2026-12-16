// One machine in Settings → Machines: its name, owner (for role owners), state, where it runs,
// Start and Stop, Rename and Delete in a menu, and for its owner the Claude subscription panel.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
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
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import {
  CircleArrowUpIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { type FormEvent, useState } from "react";

import { fieldAria, FormField, useFocusFirstInvalid } from "~/features/auth/form-field";
import { SettingsRow } from "~/features/settings/settings-row";
import type { MachineView } from "~/harness/machine-api-types";
import { MACHINE_NAME_HINT, parseMachineName } from "~/harness/machine-request";
import { formatClock, useTimeZone } from "~/lib/time";

import { machineErrorText } from "./api";
import { DeleteMachineDialog } from "./delete-machine-dialog";
import {
  canStart,
  canStop,
  IDLE_STOP_NOTE,
  machinePlaceText,
  type MachineState,
  machineState,
  machineStateText,
  runnersOn,
  startError,
  STOP_BLOCKED,
} from "./machine-state";
import { useRenameMachine, useStartMachine, useStopMachine } from "./queries";
import { SignInPanel } from "./sign-in-panel";

/** The dot before a settled state. A changing state shows a spinner instead. */
const DOT: Record<MachineState["kind"], string> = {
  not_created: "bg-muted-foreground/50",
  starting: "",
  stopping: "",
  running: "bg-success",
  idle: "bg-info",
  stopped: "bg-muted-foreground/50",
  problem: "bg-error",
};

function StateLine({ state }: { state: MachineState }) {
  const zone = useTimeZone();
  const changing = state.kind === "starting" || state.kind === "stopping";
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {changing ? (
        <Spinner aria-hidden="true" size="xs" tone="muted" />
      ) : (
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", DOT[state.kind])}
        />
      )}
      <span
        className={cn(
          "min-w-0 break-words",
          state.kind === "problem" ? "text-destructive-foreground" : "text-foreground",
        )}
      >
        {machineStateText(state, (at) => formatClock(at, zone))}
      </span>
    </span>
  );
}

export function MachineCard({
  machine,
  showOwner,
  mine,
}: {
  machine: MachineView;
  /** Role owners see whose machine it is. */
  showOwner: boolean;
  /** The viewer owns the machine. */
  mine: boolean;
}) {
  const start = useStartMachine();
  const stop = useStopMachine();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const state = machineState(machine);
  const runners = runnersOn(machine);
  const startable = canStart(machine);

  const startMachine = () =>
    start.mutate(machine.machineId, {
      onSuccess: (result) => {
        const message = startError(result);
        if (message === null) return;
        toastManager.add({
          type: "error",
          title: `${machine.name} could not start`,
          description: message,
        });
      },
      onError: (error) =>
        toastManager.add({
          type: "error",
          title: `${machine.name} could not start`,
          description: machineErrorText(error),
        }),
    });

  const stopMachine = () =>
    stop.mutate(machine.machineId, {
      onError: (error) =>
        toastManager.add({
          type: "error",
          title: `${machine.name} could not stop`,
          description: machineErrorText(error),
        }),
    });

  const owner = machine.ownerName ?? machine.owner;
  return (
    <>
      <SettingsRow
        control={
          <>
            {startable ? (
              <Button
                disabled={start.isPending}
                onClick={startMachine}
                size="compact"
                variant="outline"
              >
                {start.isPending ? <Spinner /> : <PlayIcon aria-hidden="true" />}
                Start
              </Button>
            ) : (
              <Button
                disabled={stop.isPending || !canStop(machine) || runners > 0}
                onClick={stopMachine}
                size="compact"
                variant="outline"
              >
                {stop.isPending ? <Spinner /> : <SquareIcon aria-hidden="true" />}
                Stop
              </Button>
            )}
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    aria-label={`Actions for ${machine.name}`}
                    size="icon-sm"
                    variant="ghost-muted"
                  />
                }
              >
                <MoreHorizontalIcon aria-hidden="true" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => setRenaming(true)}>
                  <PencilIcon aria-hidden="true" />
                  Rename
                </MenuItem>
                <MenuItem onClick={() => setDeleting(true)} variant="destructive">
                  <Trash2Icon aria-hidden="true" />
                  Delete
                </MenuItem>
              </MenuPopup>
            </Menu>
          </>
        }
        description={
          <>
            <span className="block">{machinePlaceText(machine)}</span>
            {showOwner ? (
              <span className="block">
                Owner: {owner}
                {mine ? " (you)" : ""}
              </span>
            ) : null}
          </>
        }
        status={
          <div className="flex flex-col gap-1">
            <StateLine state={state} />
            {runners > 0 ? <span>{STOP_BLOCKED}</span> : null}
            {machine.updateWaiting ? (
              <span className="flex items-center gap-1.5">
                <CircleArrowUpIcon aria-hidden="true" className="size-3.5 shrink-0" />
                Update waits for the next start
              </span>
            ) : null}
            <span>{IDLE_STOP_NOTE}</span>
          </div>
        }
        title={machine.name}
      >
        {mine ? <SignInPanel machine={machine} /> : null}
      </SettingsRow>
      <RenameMachineDialog
        machine={renaming ? machine : null}
        onOpenChange={(open) => setRenaming(open)}
      />
      <DeleteMachineDialog
        machine={deleting ? machine : null}
        onOpenChange={(open) => setDeleting(open)}
      />
    </>
  );
}

/** `machine` null keeps the dialog closed. */
function RenameMachineDialog({
  machine,
  onOpenChange,
}: {
  machine: MachineView | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={machine !== null}>
      {machine ? (
        <RenameForm key={machine.machineId} machine={machine} onDone={() => onOpenChange(false)} />
      ) : null}
    </Dialog>
  );
}

function RenameForm({ machine, onDone }: { machine: MachineView; onDone: () => void }) {
  const rename = useRenameMachine();
  const [value, setValue] = useState(machine.name);
  const [error, setError] = useState<string | null>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = parseMachineName({ name: value });
    if (name === null) {
      setError(MACHINE_NAME_HINT);
      focusFirstInvalid();
      return;
    }
    if (name !== machine.name) {
      rename.mutate(
        { machineId: machine.machineId, name },
        {
          onError: (cause) =>
            toastManager.add({
              type: "error",
              title: "Couldn't rename the machine",
              description: machineErrorText(cause),
            }),
        },
      );
    }
    onDone();
  };

  return (
    <DialogPopup className="max-w-sm" closeButtonSize="icon-sm">
      <form className="contents" noValidate onSubmit={submit} ref={formRef}>
        <DialogHeader>
          <DialogTitle>Rename {machine.name}</DialogTitle>
          <DialogDescription>The name shows here and when you start a chat.</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <FormField error={error} id="rename-machine" label="Name">
            <Input
              {...fieldAria("rename-machine", { error })}
              autoComplete="off"
              // The dialog's one field takes the keyboard when it opens.
              autoFocus
              id="rename-machine"
              onChange={(event) => {
                setValue(event.currentTarget.value);
                setError(null);
              }}
              value={value}
              size="default"
            />
          </FormField>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="default" />}>Cancel</DialogClose>
          <Button type="submit" size="default">
            Save name
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
