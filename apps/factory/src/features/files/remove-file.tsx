// "Remove from task" on the files a task's description carries (D153): the task panel provides
// the action to the attachments under its description, and each attachment's actions show the
// button. Only people who may change the task get it. The file leaves the task; the description's
// history keeps it, so restoring a version that had it brings it back (lib/description.ts).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { XIcon } from "lucide-react";
import { createContext, type ReactNode, use } from "react";

import type { FileView } from "./file-urls";

interface RemoveFile {
  /** What the button says: "Remove from task". */
  label: string;
  remove: (file: Pick<FileView, "id" | "name">) => void;
}

const RemoveFileContext = createContext<RemoveFile | null>(null);

/** Gives the attachments inside a way to remove a file, or none (null). */
export function RemoveFileProvider({
  value,
  children,
}: {
  value: RemoveFile | null;
  children: ReactNode;
}) {
  return <RemoveFileContext value={value}>{children}</RemoveFileContext>;
}

/** The remove action the attachments may offer, or null. */
export function useRemoveFile(): RemoveFile | null {
  return use(RemoveFileContext);
}

/** The button, when the attachments have a remove action. */
export function RemoveFileButton({ file }: { file: Pick<FileView, "id" | "name"> }) {
  const action = useRemoveFile();
  if (!action) return null;
  return (
    <SharedTooltipTrigger
      label={action.label}
      render={
        <Button
          aria-label={`${action.label}: ${file.name}`}
          onClick={() => action.remove(file)}
          size="icon-xs"
          type="button"
          variant="ghost-muted"
        />
      }
    >
      <XIcon aria-hidden="true" className="size-3" />
    </SharedTooltipTrigger>
  );
}
