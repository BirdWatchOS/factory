// Adds a Google Cloud account (owners only): a name, the service account key (a .json file read
// into the field, or its text pasted), the zone servers run in, and optionally the service
// account the machines run as. The backend checks the key with Google, then stores it
// encrypted; it is never sent back. The key leaves this dialog's state when it closes. Add server
// always uses the oldest account, so when one exists the text says new servers keep going there.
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
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { CircleAlertIcon, FileUpIcon } from "lucide-react";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";

import { fieldAria, FormField, useFocusFirstInvalid } from "~/features/auth/form-field";
import { errorText } from "~/lib/board";

import { checkKeyFile, DEFAULT_ZONE, vmServiceAccountProblem, zoneProblem } from "./code-servers";
import { useAddCloudAccount } from "./mutations";

const NAME_MAX = 60;

interface Problems {
  name: string | null;
  key: string | null;
  zone: string | null;
  vm: string | null;
}

const NO_PROBLEMS: Problems = { name: null, key: null, zone: null, vm: null };

export function AddCloudAccountDialog({
  open,
  onOpenChange,
  newServersIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The name of the account new servers go in now (the oldest), or null when there is none. */
  newServersIn: string | null;
}) {
  const add = useAddCloudAccount();
  const fileRef = useRef<HTMLInputElement>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();
  const [name, setName] = useState("");
  const [keyJson, setKeyJson] = useState("");
  const [zone, setZone] = useState(DEFAULT_ZONE);
  const [vmServiceAccount, setVmServiceAccount] = useState("");
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS);
  const [error, setError] = useState<string | null>(null);
  const key = checkKeyFile(keyJson);

  const reset = () => {
    setName("");
    setKeyJson("");
    setZone(DEFAULT_ZONE);
    setVmServiceAccount("");
    setProblems(NO_PROBLEMS);
    setError(null);
  };

  const changeOpen = (next: boolean) => {
    if (add.isPending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const takeKeyText = (text: string) => {
    setKeyJson(text);
    setProblems((current) => ({ ...current, key: null }));
    const read = checkKeyFile(text);
    // The project is a good first name.
    if (read.ok && !name.trim()) setName(read.projectId.slice(0, NAME_MAX));
  };

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const chosen = input.files?.[0];
    // Choosing the same file again fires a change too.
    input.value = "";
    if (!chosen) return;
    try {
      takeKeyText(await chosen.text());
    } catch {
      setProblems((current) => ({ ...current, key: "That file could not be read." }));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (add.isPending) return;
    const trimmed = name.trim();
    const found: Problems = {
      name:
        trimmed.length === 0
          ? "Give the account a name."
          : trimmed.length > NAME_MAX
            ? `Use at most ${NAME_MAX} characters.`
            : null,
      key: key.ok ? null : key.problem,
      zone: zoneProblem(zone),
      vm: vmServiceAccountProblem(vmServiceAccount),
    };
    setProblems(found);
    if (found.name || found.key || found.zone || found.vm) {
      focusFirstInvalid();
      return;
    }
    setError(null);
    const vm = vmServiceAccount.trim();
    try {
      await add.mutateAsync({
        name: trimmed,
        keyJson,
        zone: zone.trim(),
        ...(vm ? { vmServiceAccount: vm } : {}),
      });
      toastManager.add({
        type: "success",
        title: `Added ${trimmed}`,
        description:
          newServersIn === null
            ? "People can now add servers."
            : `New servers keep going in ${newServersIn}. ${trimmed} is used once the older accounts are removed.`,
      });
      reset();
      onOpenChange(false);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <Dialog onOpenChange={changeOpen} open={open}>
      <DialogPopup className="max-w-lg" closeButtonSize="icon-sm">
        <form
          className="contents"
          noValidate
          onSubmit={(event) => void submit(event)}
          ref={formRef}
        >
          <DialogHeader>
            <DialogTitle>Add Google Cloud account</DialogTitle>
            <DialogDescription>
              {newServersIn === null
                ? "Code servers are created in its project."
                : `New servers keep going in ${newServersIn}, the oldest account; this one is used once the older ones are removed.`}{" "}
              Factory checks the key with Google, stores it encrypted, and never shows it again.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <FormField
                error={problems.name}
                hint="Shown next to each server made in it."
                id="account-name"
                label="Name"
              >
                <Input
                  {...fieldAria("account-name", { error: problems.name, hint: true })}
                  autoComplete="off"
                  // The dialog's first field takes the keyboard when it opens.
                  autoFocus
                  id="account-name"
                  maxLength={NAME_MAX}
                  onChange={(event) => setName(event.currentTarget.value)}
                  placeholder="Main Google Cloud"
                  size="default"
                  value={name}
                />
              </FormField>
              <FormField
                action={
                  <Button
                    disabled={add.isPending}
                    onClick={() => fileRef.current?.click()}
                    size="xs"
                    variant="outline"
                  >
                    <FileUpIcon aria-hidden="true" />
                    Choose file
                  </Button>
                }
                error={problems.key}
                hint={
                  key.ok
                    ? `Project ${key.projectId}, service account ${key.clientEmail}.`
                    : "The service account's JSON key file. Choose the file, or paste its text."
                }
                hintMet={key.ok}
                id="account-key"
                label="Key"
              >
                <input
                  accept=".json,application/json"
                  hidden
                  onChange={(event) => void chooseFile(event)}
                  ref={fileRef}
                  type="file"
                />
                <div className="font-mono">
                  <Textarea
                    {...fieldAria("account-key", { error: problems.key, hint: true })}
                    autoComplete="off"
                    id="account-key"
                    onChange={(event) => takeKeyText(event.currentTarget.value)}
                    placeholder='{"type": "service_account", ...}'
                    readOnly={add.isPending}
                    rows={5}
                    size="default"
                    spellCheck={false}
                    value={keyJson}
                  />
                </div>
              </FormField>
              <FormField
                error={problems.zone}
                hint="Where its servers run."
                id="account-zone"
                label="Zone"
              >
                <Input
                  {...fieldAria("account-zone", { error: problems.zone, hint: true })}
                  autoCapitalize="none"
                  autoComplete="off"
                  id="account-zone"
                  onChange={(event) => setZone(event.currentTarget.value)}
                  placeholder={DEFAULT_ZONE}
                  size="default"
                  spellCheck={false}
                  value={zone}
                />
              </FormField>
              <FormField
                error={problems.vm}
                hint="Optional. The service account the machines run as, if they need Google Cloud access."
                id="account-vm"
                label="VM service account"
              >
                <Input
                  {...fieldAria("account-vm", { error: problems.vm, hint: true })}
                  autoCapitalize="none"
                  autoComplete="off"
                  id="account-vm"
                  inputMode="email"
                  onChange={(event) => setVmServiceAccount(event.currentTarget.value)}
                  placeholder="name@project.iam.gserviceaccount.com"
                  size="default"
                  spellCheck={false}
                  value={vmServiceAccount}
                />
              </FormField>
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
              disabled={add.isPending}
              render={<Button size="default" variant="outline" />}
            >
              Cancel
            </DialogClose>
            <Button disabled={add.isPending} size="default" type="submit">
              {add.isPending ? <Spinner /> : null}
              {add.isPending ? "Checking the key…" : "Add account"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
