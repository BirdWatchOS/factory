// What every place that writes a message needs for its files: the tray's chips, the attach
// picker, a way to take picked, pasted or dropped files, and the notice that lists files refused
// before upload (shown in the composer's banner dock, or under a dialog's field). Hidden when
// uploads aren't set up on this server.
import type { ComposerBannerStackItem } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBannerStack";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useAttachPicker } from "./attach-button";
import { useFilesEnabled } from "./files-settings";
import type { Picked } from "./intake";
import { traySummary, type UploadItem, uploads, useUploadNotice, useUploads } from "./upload-store";

/** "notes.txt is empty. A message can carry up to 10 files." */
export function noticeText(lines: readonly string[]): string {
  return lines.join(" ");
}

export interface ComposerFiles {
  /** Uploads work here: show the attach button and take paste and drop. */
  enabled: boolean;
  items: UploadItem[];
  summary: ReturnType<typeof traySummary>;
  /** Takes files into the tray. `pasted` renames the browser's generic "image.png". */
  attach: (picked: Picked, options?: { pasted?: boolean }) => void;
  openPicker: () => void;
  /** The hidden file input; render it once inside the composer. */
  pickerInput: ReactNode;
  /** The files refused before upload, as one dismissible banner, or null. */
  notice: ComposerBannerStackItem | null;
  noticeLines: string[];
  dismissNotice: () => void;
}

export function useComposerFiles(composer: string, board: string): ComposerFiles {
  const enabled = useFilesEnabled();
  const items = useUploads(composer);
  const lines = useUploadNotice(composer);
  const attach = useStableCallback((picked: Picked, options?: { pasted?: boolean }) => {
    if (!enabled) return;
    uploads.attach(composer, board, picked, { pasted: options?.pasted ?? false });
  });
  const picker = useAttachPicker((files) => attach({ files, folders: [] }));
  const dismissNotice = () => uploads.dismissNotice(composer);
  return {
    enabled,
    items,
    summary: traySummary(items),
    attach,
    openPicker: picker.open,
    pickerInput: enabled ? picker.input : null,
    notice:
      lines.length > 0
        ? {
            id: "refused-files",
            variant: "error",
            icon: <CircleAlertIcon />,
            // The banner cuts its title to one line; this notice wraps, so every refused file
            // and the limit stay readable.
            title: (
              <span className="whitespace-normal wrap-break-word" role="alert">
                {noticeText(lines)}
              </span>
            ),
            dismissLabel: "Dismiss",
            onDismiss: dismissNotice,
          }
        : null,
    noticeLines: lines,
    dismissNotice,
  };
}
