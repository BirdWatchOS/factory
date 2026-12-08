// "New board" from the board switcher (owners only). The new board shows in the switcher at once
// and opens when the server confirms it.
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
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlertIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { useBoardMutation } from "~/data/mutations";
import { api } from "~/lib/api";
import { errorText } from "~/lib/board";

const MAX_BOARD_NAME = 64;

/** Why a board name would be refused, or null. Same rules as the server. */
export function boardNameProblem(name: string): string | null {
  if (name.length === 0) return "Enter a name.";
  if (name.length > MAX_BOARD_NAME) return `A board name is at most ${MAX_BOARD_NAME} characters.`;
  if (name.includes("/")) return "A board name cannot contain /.";
  return null;
}

export function CreateBoardDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-md" closeButtonSize="icon-sm">
        <CreateBoardForm onDone={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  );
}

function CreateBoardForm({ onDone }: { onDone: () => void }) {
  const id = useId();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = useBoardMutation(
    api.board.createBoard,
    (store, args) => {
      const boards = store.getQuery(api.board.boards, {});
      if (!boards || boards.some((board) => board.name === args.name)) return;
      store.setQuery(api.board.boards, {}, [...boards, { name: args.name, createdAt: Date.now() }]);
    },
    {
      errorToast: false,
      onSuccess: (result) => {
        onDone();
        void navigate({ to: "/board/$board", params: { board: result.name } });
      },
      onError: (failure) => setError(errorText(failure)),
    },
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;
    const value = name.trim();
    const problem = boardNameProblem(value);
    setError(problem);
    if (problem) return;
    create.mutate({ name: value });
  };

  return (
    <form className="contents" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>New board</DialogTitle>
        <DialogDescription>A board has its own channels and tasks.</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              aria-describedby={error ? `${id}-error` : `${id}-hint`}
              aria-invalid={error ? true : undefined}
              autoComplete="off"
              id={`${id}-name`}
              maxLength={MAX_BOARD_NAME}
              name="name"
              onChange={(event) => setName(event.target.value)}
              placeholder="design"
              spellCheck={false}
              value={name}
              size="default"
            />
            <p className="text-muted-foreground text-xs" id={`${id}-hint`}>
              Up to 64 characters, without /.
            </p>
          </div>
          {error ? (
            <Alert id={`${id}-error`} role="alert" variant="error">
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
          {create.isPending ? <Spinner className="size-4" /> : null}
          Create board
        </Button>
      </DialogFooter>
    </form>
  );
}
