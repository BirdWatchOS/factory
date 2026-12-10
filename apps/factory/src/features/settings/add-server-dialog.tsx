// Adds a code server: a name, the cloud account it is made in, and the machine and disk sizes.
// The backend makes the machine and sets it up in the background (about 5 minutes); the list
// shows its progress. With no cloud account yet, the dialog says an owner must add one first.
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
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlertIcon, CloudIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { useMe } from "~/data/queries";
import { fieldAria, FormField } from "~/features/auth/form-field";
import { errorText } from "~/lib/board";

import {
  DEFAULT_DISK_GB,
  DEFAULT_MACHINE_TYPE,
  DISK_SIZES_GB,
  MACHINE_SIZES,
  machineText,
} from "./code-servers";
import { useCreateServer } from "./mutations";
import { settingsQ } from "./queries";

const NAME_MAX = 40;

export function AddServerDialog({
  board,
  open,
  onOpenChange,
}: {
  board: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const me = useMe();
  const { data: accounts } = useSuspenseQuery(settingsQ.cloudAccounts());
  const create = useCreateServer();
  const [name, setName] = useState("");
  const [chosenAccount, setChosenAccount] = useState<string | null>(null);
  const [machineType, setMachineType] = useState<string>(DEFAULT_MACHINE_TYPE);
  const [diskGb, setDiskGb] = useState<number>(DEFAULT_DISK_GB);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The first account until one is picked, and again if the picked one is removed.
  const account = accounts.find((each) => each.id === chosenAccount) ?? accounts[0] ?? null;

  const reset = () => {
    setName("");
    setChosenAccount(null);
    setMachineType(DEFAULT_MACHINE_TYPE);
    setDiskGb(DEFAULT_DISK_GB);
    setNameError(null);
    setError(null);
  };

  const changeOpen = (next: boolean) => {
    if (create.isPending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending || !account) return;
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setNameError("Give the server a name.");
      return;
    }
    if (trimmed.length > NAME_MAX) {
      setNameError(`Use at most ${NAME_MAX} characters.`);
      return;
    }
    setNameError(null);
    setError(null);
    try {
      await create.mutateAsync({ name: trimmed, cloudAccountId: account.id, machineType, diskGb });
      toastManager.add({
        type: "success",
        title: `Creating ${trimmed}`,
        description: "Setup takes about 5 minutes. The list shows how it goes.",
      });
      reset();
      onOpenChange(false);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <Dialog onOpenChange={changeOpen} open={open}>
      <DialogPopup className="max-w-md" closeButtonSize="icon-sm">
        <form className="contents" noValidate onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>Add server</DialogTitle>
            <DialogDescription>
              A new machine in Google Cloud that runs T3 Code's server and your coding agents. Setup
              takes about 5 minutes.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <FormField
                error={nameError}
                hint="Shown here and in Code."
                id="server-name"
                label="Name"
              >
                <Input
                  {...fieldAria("server-name", { error: nameError, hint: true })}
                  autoComplete="off"
                  // The dialog's first field takes the keyboard when it opens.
                  autoFocus
                  id="server-name"
                  maxLength={NAME_MAX}
                  onChange={(event) => setName(event.currentTarget.value)}
                  placeholder="main"
                  size="default"
                  value={name}
                />
              </FormField>
              {account ? (
                <FormField id="server-account" label="Cloud account">
                  <Select
                    onValueChange={(value) => {
                      if (typeof value === "string") setChosenAccount(value);
                    }}
                    value={account.id}
                  >
                    <SelectTrigger id="server-account">
                      <SelectValue>
                        {account.name} · {account.zone}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {accounts.map((each) => (
                        <SelectItem key={each.id} value={each.id}>
                          {each.name} · {each.zone}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </FormField>
              ) : (
                <Alert variant="info">
                  <CloudIcon aria-hidden="true" />
                  <AlertDescription>
                    <p>
                      There is no cloud account yet.{" "}
                      {me.role === "owner"
                        ? "Add a Google Cloud account first, in "
                        : "An owner must add one first, in "}
                      <Link
                        className="font-medium text-foreground underline-offset-4 hover:underline"
                        params={{ board }}
                        replace
                        to="/board/$board/settings/cloud-accounts"
                      >
                        Cloud accounts
                      </Link>
                      .
                    </p>
                  </AlertDescription>
                </Alert>
              )}
              <div className="grid grid-cols-2 gap-3">
                <FormField id="server-machine" label="Machine size">
                  <Select
                    onValueChange={(value) => {
                      if (typeof value === "string") setMachineType(value);
                    }}
                    value={machineType}
                  >
                    <SelectTrigger id="server-machine">
                      <SelectValue>{machineText(machineType)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {MACHINE_SIZES.map((size) => (
                        <SelectItem key={size.type} value={size.type}>
                          {machineText(size.type)}
                          <span className="ms-1.5 text-muted-foreground">{size.type}</span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </FormField>
                <FormField id="server-disk" label="Disk size">
                  <Select
                    onValueChange={(value) => {
                      if (typeof value === "number") setDiskGb(value);
                    }}
                    value={diskGb}
                  >
                    <SelectTrigger id="server-disk">
                      <SelectValue>{diskGb} GB</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {DISK_SIZES_GB.map((size) => (
                        <SelectItem key={size} value={size}>
                          {size} GB
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </FormField>
              </div>
              <p className="text-muted-foreground text-xs leading-4">
                An e2-standard-4 with a 100 GB disk costs about $111 a month if it runs all the
                time. Stop it when you are not using it.
              </p>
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
              render={<Button size="default" variant="outline" />}
            >
              Cancel
            </DialogClose>
            <Button disabled={create.isPending || !account} size="default" type="submit">
              {create.isPending ? <Spinner /> : null}
              Add server
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
