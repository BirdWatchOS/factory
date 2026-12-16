// Adds a machine (people with role owner): a name and the person who owns it, by default yourself,
// from active people without a live machine. The server asks the machine provider (Google Cloud)
// to create it at once; it then starts by itself. When the machine provider refuses, the machine
// is still added: the dialog closes with the refusal in a toast, and its card offers Start.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/select";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { fieldAria, FormField, useFocusFirstInvalid } from "~/features/auth/form-field";
import { settingsQ } from "~/features/settings/queries";
import type { MachineView } from "~/harness/machine-api-types";
import { MACHINE_NAME_HINT, MACHINE_NAME_MAX, parseMachineName } from "~/harness/machine-request";

import { machineErrorText } from "./api";
import { defaultOwner, NEW_MACHINE_COST, NEW_MACHINE_SHAPE, ownerChoices } from "./machine-state";
import { useCreateMachine } from "./queries";

export function AddMachineDialog({
  open,
  onOpenChange,
  machines,
  me,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The live machines: their owners are not offered. */
  machines: readonly MachineView[];
  /** Your principal (user:<handle>), the default owner. */
  me: string;
}) {
  const create = useCreateMachine();
  const people = useQuery({ ...settingsQ.people(), enabled: open });
  const [name, setName] = useState("");
  // The owner picked in the menu; null keeps the default.
  const [picked, setPicked] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const choices = ownerChoices(people.data ?? [], machines);
  const owner =
    picked !== null && choices.some((choice) => choice.principal === picked)
      ? picked
      : defaultOwner(choices, me);
  const ownerName = choices.find((choice) => choice.principal === owner)?.name ?? null;
  const nobodyLeft = people.isSuccess && choices.length === 0;

  const changeOpen = (next: boolean) => {
    if (create.isPending) return;
    if (!next) {
      setName("");
      setPicked(null);
      setNameError(null);
      setError(null);
    }
    onOpenChange(next);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending) return;
    const parsed = parseMachineName({ name });
    if (parsed === null) {
      setNameError(MACHINE_NAME_HINT);
      focusFirstInvalid();
      return;
    }
    if (owner === null) return;
    setNameError(null);
    setError(null);
    let view: MachineView;
    try {
      view = await create.mutateAsync({ name: parsed, owner });
    } catch (cause) {
      setError(machineErrorText(cause));
      return;
    }
    changeOpen(false);
    // The machine provider refused to create it. The record exists, so adding again is refused:
    // the card shows "Not created", and its Start asks the machine provider again.
    if (view.power === "absent" && view.detail) {
      toastManager.add({
        type: "error",
        title: `${view.name} could not be created`,
        description: view.detail,
      });
    }
  }

  return (
    <Dialog onOpenChange={changeOpen} open={open}>
      <DialogPopup className="max-w-md" closeButtonSize="icon-sm">
        <form
          className="contents"
          noValidate
          onSubmit={(event) => void submit(event)}
          ref={formRef}
        >
          <DialogHeader>
            <DialogTitle>Add a machine</DialogTitle>
            <DialogDescription>
              A machine is a computer that runs its owner's chats, many at once, and keeps their
              files. Only its owner's chats run on it.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <FormField
                error={nameError}
                hint={`1 to ${MACHINE_NAME_MAX} characters. You can rename it later.`}
                id="machine-name"
                label="Name"
              >
                <Input
                  {...fieldAria("machine-name", { error: nameError, hint: true })}
                  autoComplete="off"
                  // The dialog's first field takes the keyboard when it opens.
                  autoFocus
                  id="machine-name"
                  onChange={(event) => {
                    setName(event.currentTarget.value);
                    setNameError(null);
                  }}
                  placeholder="My machine"
                  value={name}
                  size="default"
                />
              </FormField>
              <FormField
                hint={
                  nobodyLeft
                    ? "Everyone already has a machine."
                    : "Only this person's chats run on it."
                }
                id="machine-owner"
                label="Owner"
              >
                {people.isPending ? (
                  <p className="flex items-center gap-2 text-muted-foreground text-sm">
                    <Spinner aria-hidden="true" size="sm" tone="muted" />
                    Loading people…
                  </p>
                ) : (
                  <Select
                    disabled={choices.length === 0}
                    onValueChange={(value) => {
                      if (typeof value === "string") setPicked(value);
                    }}
                    value={owner}
                  >
                    <SelectTrigger aria-describedby="machine-owner-hint" id="machine-owner">
                      <SelectValue>{ownerName ?? "Nobody left"}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {choices.map((choice) => (
                        <SelectItem key={choice.principal} value={choice.principal}>
                          {choice.principal === me ? `${choice.name} (you)` : choice.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                )}
              </FormField>
              <div className="flex flex-col gap-1 rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5 text-xs">
                <p className="text-foreground">{NEW_MACHINE_SHAPE}</p>
                <p className="text-muted-foreground">{NEW_MACHINE_COST}</p>
              </div>
              {people.isError ? (
                <Alert role="alert" variant="error">
                  <CircleAlertIcon />
                  <AlertDescription>
                    The list of people could not be loaded. Try again.
                  </AlertDescription>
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
              disabled={create.isPending}
              render={<Button variant="outline" size="default" />}
            >
              Cancel
            </DialogClose>
            <Button disabled={create.isPending || owner === null} type="submit" size="default">
              {create.isPending ? <Spinner /> : null}
              Add machine
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
