// Confirms a change that is hard to undo: delete, revoke, change a role, disable, cancel or
// reject. The title names the thing, the body says what happens, and Cancel has focus
// first so Enter never confirms by accident.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert-dialog";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { CircleAlertIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { DestructiveButton } from "~/components/destructive-button";
import { errorText } from "~/lib/board";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names the thing: "Delete message #12 by toan?" */
  title: ReactNode;
  /** States the consequence: "It disappears for everyone. Replies stay." */
  description?: ReactNode;
  /** The confirm button's words: "Delete message". */
  confirmLabel: string;
  cancelLabel?: string;
  /**
   * A red confirm button (DestructiveButton: filled, in a red dark enough for its white words). On
   * by default; turn it off for changes that destroy nothing.
   */
  destructive?: boolean;
  /**
   * Runs on confirm. When it returns a promise, the dialog waits for it with a spinner, closes
   * when it resolves, and shows the error when it rejects.
   */
  onConfirm: () => void | Promise<unknown>;
  /** Extra content under the description, such as a list of what is affected. */
  children?: ReactNode;
  className?: string;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = true,
  onConfirm,
  children,
  className,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changeOpen = (next: boolean) => {
    if (pending) return;
    if (!next) setError(null);
    onOpenChange(next);
  };

  const confirm = async () => {
    setError(null);
    const result = onConfirm();
    if (!(result instanceof Promise)) {
      onOpenChange(false);
      return;
    }
    setPending(true);
    try {
      await result;
      setPending(false);
      onOpenChange(false);
    } catch (cause) {
      setPending(false);
      setError(errorText(cause));
    }
  };

  return (
    <AlertDialog onOpenChange={changeOpen} open={open}>
      <AlertDialogPopup className={cn("max-w-md", className)} initialFocus={cancelRef}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
          {children}
          {error ? (
            <Alert role="alert" variant="error">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose
            disabled={pending}
            render={<Button disabled={pending} ref={cancelRef} variant="outline" size="default" />}
          >
            {cancelLabel}
          </AlertDialogClose>
          {destructive ? (
            <DestructiveButton disabled={pending} onClick={() => void confirm()} size="default">
              {pending ? <Spinner className="size-4" /> : null}
              {confirmLabel}
            </DestructiveButton>
          ) : (
            <Button
              disabled={pending}
              onClick={() => void confirm()}
              variant="default"
              size="default"
            >
              {pending ? <Spinner className="size-4" /> : null}
              {confirmLabel}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
