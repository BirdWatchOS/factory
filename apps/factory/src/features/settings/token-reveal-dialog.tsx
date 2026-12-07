// Shows a new token or service key once. It is an alert dialog, so a click outside cannot close
// it by accident: the person closes it after copying.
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
import { useState } from "react";

import { CommandBlock } from "./command-block";

export interface CreatedToken {
  token: string;
  principal: string;
  kind: "person" | "service";
  name: string;
}

export function TokenRevealDialog({
  created,
  onClose,
}: {
  created: CreatedToken | null;
  onClose: () => void;
}) {
  // Keeps the last token on screen while the dialog animates closed.
  const [shown, setShown] = useState(created);
  if (created && created !== shown) setShown(created);
  const what = shown?.kind === "service" ? "service key" : "token";

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={created !== null}
    >
      <AlertDialogPopup className="max-w-lg">
        {shown ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="text-lg">Copy your new {what} now</AlertDialogTitle>
              <AlertDialogDescription>
                “{shown.name}” acts as{" "}
                <span className="font-medium text-foreground">{shown.principal}</span>. This is the
                only time it is shown: Factory keeps only a fingerprint of it. If you lose it,
                revoke it and make a new one.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="flex flex-col gap-3 px-6 pb-6">
              <CommandBlock className="break-all" label={`Copy ${what}`} value={shown.token} />
              <p className="text-muted-foreground text-xs">
                For a terminal, or the environment of the agent that uses it:
              </p>
              <CommandBlock
                label="Copy export line"
                value={`export FACTORY_TOKEN=${shown.token}`}
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button />}>I've copied it</AlertDialogClose>
            </AlertDialogFooter>
          </>
        ) : null}
      </AlertDialogPopup>
    </AlertDialog>
  );
}
