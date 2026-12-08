// Makes a personal token: it acts as you, and an agent tells itself apart with X-Board-Profile.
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

import { fieldAria, FormField } from "~/features/auth/form-field";
import { errorText } from "~/lib/board";

import { useCreateToken } from "./mutations";
import type { CreatedToken } from "./token-reveal-dialog";

const NAME_MAX = 64;

export function NewTokenDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (created: CreatedToken) => void;
}) {
  const create = useCreateToken();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const changeOpen = (next: boolean) => {
    if (create.isPending) return;
    if (!next) {
      setName("");
      setNameError(null);
      setError(null);
    }
    onOpenChange(next);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending) return;
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setNameError("Give the token a name.");
      return;
    }
    if (trimmed.length > NAME_MAX) {
      setNameError(`Use at most ${NAME_MAX} characters.`);
      return;
    }
    setNameError(null);
    setError(null);
    try {
      const result = await create.mutateAsync({ kind: "person", name: trimmed });
      onCreated({ ...result, kind: "person", name: trimmed });
      setName("");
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
            <DialogTitle>New personal token</DialogTitle>
            <DialogDescription>
              It acts as you, with your access. Name it after the machine or agent that uses it.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <FormField
                error={nameError}
                hint="Only you see this name."
                id="token-name"
                label="Name"
              >
                <Input
                  {...fieldAria("token-name", { error: nameError, hint: true })}
                  autoComplete="off"
                  // The dialog has one field; it takes the keyboard when the dialog opens.
                  autoFocus
                  id="token-name"
                  maxLength={NAME_MAX}
                  onChange={(event) => setName(event.currentTarget.value)}
                  placeholder="laptop claude"
                  value={name}
                  size="default"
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
              disabled={create.isPending}
              render={<Button variant="outline" size="default" />}
            >
              Cancel
            </DialogClose>
            <Button disabled={create.isPending} type="submit" size="default">
              {create.isPending ? <Spinner /> : null}
              Make token
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
