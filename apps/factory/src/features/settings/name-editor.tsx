// Changing a display name: your own on the Account page (inline, with Edit), or anyone's from
// People (owners, in a small dialog). Both show the new name at once and roll back with an error
// toast if the server refuses. The rule is the server's: 1 to 100 characters.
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
import { PencilIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";

import { fieldAria, FormField, useFocusFirstInvalid } from "~/features/auth/form-field";

import { useSetName } from "./mutations";

const NAME_MAX = 100;

/** What is wrong with a name, or null when the server will take it. */
export function nameProblem(value: string): string | null {
  const name = value.trim();
  if (!name) return "Enter a name.";
  if (name.length > NAME_MAX) return `A name is at most ${NAME_MAX} characters.`;
  return null;
}

/** Your name with an Edit button; Edit turns it into a field with Save and Cancel. */
export function NameEditor({ name, avatar }: { name: string; avatar: ReactNode }) {
  const setName = useSetName();
  // The text being edited, or null while the name is only shown.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Focus goes back to Edit after Save or Cancel, not on the first visit.
  const [edited, setEdited] = useState(false);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const stop = () => {
    setDraft(null);
    setError(null);
    setEdited(true);
  };

  if (draft === null) {
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        {avatar}
        <span className="truncate font-normal text-sm">{name}</span>
        <Button
          aria-label="Edit your name"
          autoFocus={edited}
          onClick={() => setDraft(name)}
          size="compact"
          variant="outline"
        >
          <PencilIcon aria-hidden="true" />
          Edit
        </Button>
      </div>
    );
  }

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = nameProblem(draft);
    if (problem) {
      setError(problem);
      focusFirstInvalid();
      return;
    }
    const next = draft.trim();
    stop();
    if (next !== name) setName.mutate({ name: next });
  };

  return (
    <form
      className="flex w-full min-w-0 flex-col gap-1.5 @min-[32rem]/settings-row:w-80"
      noValidate
      onSubmit={save}
      ref={formRef}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Input
          {...fieldAria("account-name", { error })}
          aria-label="Name"
          autoComplete="name"
          // Edit was pressed to type here.
          autoFocus
          id="account-name"
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              stop();
            }
          }}
          size="sm"
          value={draft}
        />
        <Button size="compact" type="submit">
          Save
        </Button>
        <Button onClick={stop} size="compact" type="button" variant="outline">
          Cancel
        </Button>
      </div>
      {error ? (
        <p className="text-destructive-foreground text-xs" id="account-name-error">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** Owners rename someone from People. `person` null keeps the dialog closed. */
export function RenameDialog({
  person,
  onOpenChange,
}: {
  person: { handle: string; name: string } | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={person !== null}>
      {person ? (
        <RenameForm key={person.handle} onDone={() => onOpenChange(false)} person={person} />
      ) : null}
    </Dialog>
  );
}

function RenameForm({
  person,
  onDone,
}: {
  person: { handle: string; name: string };
  onDone: () => void;
}) {
  const setName = useSetName();
  const [value, setValue] = useState(person.name);
  const [error, setError] = useState<string | null>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = nameProblem(value);
    if (problem) {
      setError(problem);
      focusFirstInvalid();
      return;
    }
    const name = value.trim();
    if (name !== person.name) setName.mutate({ name, principal: `user:${person.handle}` });
    onDone();
  };

  return (
    <DialogPopup className="max-w-sm" closeButtonSize="icon-sm">
      <form className="contents" noValidate onSubmit={submit} ref={formRef}>
        <DialogHeader>
          <DialogTitle>Rename {person.name}</DialogTitle>
          <DialogDescription>
            Everyone sees the new name next to @{person.handle}'s messages and tasks.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <FormField error={error} id="rename-name" label="Name">
              <Input
                {...fieldAria("rename-name", { error })}
                autoComplete="off"
                // The dialog's one field takes the keyboard when it opens.
                autoFocus
                id="rename-name"
                onChange={(event) => {
                  setValue(event.currentTarget.value);
                  setError(null);
                }}
                value={value}
                size="default"
              />
            </FormField>
          </div>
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
