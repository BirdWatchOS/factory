// Stop (D150): anyone who may post in the task stops its open run, from the header beside the run
// chip or from the run card. A run that has worked for more than a minute asks first. The status
// stays; when the run had moved it, the toast offers to move it back (use-run-actions.ts).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { SquareIcon } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import type { MessageView } from "~/lib/board";

import { needsStopConfirm, PENDING_RUN, type RunSummary } from "./run-model";
import { useStopRun } from "./use-run-actions";

export function StopRunButton({
  root,
  run,
  size = "xs",
}: {
  root: MessageView;
  run: RunSummary;
  size?: "xs" | "sm";
}) {
  const stop = useStopRun();
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);
  // The run Send shows before the server answers has no ID yet.
  const pending = run.id === PENDING_RUN;
  const stopNow = async () => {
    setStopping(true);
    try {
      await stop(root, run);
    } catch {
      // The toast said why.
    } finally {
      setStopping(false);
    }
  };
  return (
    <>
      <SharedTooltipTrigger
        label="Stop the agent"
        render={
          <Button
            aria-label={`Stop the agent on #${root.id}`}
            disabled={pending || stopping}
            onClick={() => {
              if (needsStopConfirm(run)) setConfirming(true);
              else void stopNow();
            }}
            size={size}
            type="button"
            variant="outline"
          />
        }
      >
        <SquareIcon aria-hidden="true" />
        Stop
      </SharedTooltipTrigger>
      <ConfirmDialog
        confirmLabel="Stop"
        description="Claude stops where it is. Its replies and files stay in the task."
        onConfirm={() => stopNow()}
        onOpenChange={setConfirming}
        open={confirming}
        title={`Stop the agent on #${root.id}?`}
      />
    </>
  );
}
