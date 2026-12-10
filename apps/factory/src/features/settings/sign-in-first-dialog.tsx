// Asks for a coding agent before a session: New session on a server where neither Claude Code
// nor Codex is signed in opens this instead of T3 Code, where the session could not do any work.
// One sign-in is enough, and the project can still be opened without one.
import { Button, InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";

import type { AccountKind } from "./queries";

export function SignInFirstDialog({
  open,
  onOpenChange,
  onSignIn,
  onOpenAnyway,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Closes this dialog and opens the sign-in dialog for the chosen coding agent. */
  onSignIn: (kind: Extract<AccountKind, "claude" | "codex">) => void;
  /** Closes this dialog and opens the project in T3 Code as it is. */
  onOpenAnyway: () => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-md" closeButtonSize="icon-sm">
        <DialogHeader>
          <DialogTitle>New session</DialogTitle>
          <DialogDescription>
            Sign in to Claude Code or Codex first. One is enough.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 px-6 pb-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              className="sm:flex-1"
              onClick={() => onSignIn("claude")}
              size="default"
              variant="outline"
            >
              Sign in to Claude Code
            </Button>
            <Button
              className="sm:flex-1"
              onClick={() => onSignIn("codex")}
              size="default"
              variant="outline"
            >
              Sign in to Codex
            </Button>
          </div>
          {/* InlineButton takes its size from its parent: this line sets the dialog's 14px text. */}
          <div className="self-start text-sm">
            <InlineButton onClick={onOpenAnyway} tone="muted">
              Open the project anyway
            </InlineButton>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
