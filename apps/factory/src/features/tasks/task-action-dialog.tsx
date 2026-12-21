import { ConfirmDialog } from "~/components/confirm-dialog";
import type { TaskActionId } from "./task-actions";

export function TaskActionDialog({
  action,
  id,
  onClose,
  onSubmit,
}: {
  action: TaskActionId | null;
  id: string;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <ConfirmDialog
      confirmLabel="Cancel task"
      description="The task will be marked Canceled. You can reopen it later."
      onConfirm={onSubmit}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={action === "cancel"}
      title={`Cancel #${id}?`}
    />
  );
}
