// A file that does not show inline: archives, documents, SVG and HTML (which always download),
// and images that never got a preview. A card up to 360 px wide:
// the kind icon, the name cut in the middle with the full name in a tooltip, and "ZIP · 4.1 MB".
// The whole card downloads the file. A PDF card opens it instead and has its own Download button.
// The hover overlay leaves out what the card itself already does, and the card keeps room at its
// end for the overlay, so it never covers the name or the PDF's Download button.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { middleTruncateAttachmentName } from "@birdwatch/factory-ui/src/vendor/t3code/components/composerInlineChip";
import { DownloadIcon } from "lucide-react";
import type { ReactNode } from "react";

import { FILE_ICONS, fileIconName, formatFileSize, sizeAndType, typeLabel } from "./file-icons";
import { downloadUrl, type FileView, openUrl } from "./file-urls";
import {
  actionCount,
  ATTACHMENT_GROUP,
  HoverActions,
  hoverActionSet,
  hoverActionsWidth,
} from "./hover-actions";
import { useRemoveFile } from "./remove-file";

/** The card's accessible name: "Download report.zip, 4.1 MB ZIP" (or "Open … PDF"). */
export function fileCardLabel(
  file: Pick<FileView, "name" | "size" | "type">,
  action: "download" | "open",
): string {
  return `${action === "open" ? "Open" : "Download"} ${file.name}, ${sizeAndType(file)}`;
}

export function FileCard({
  file,
  action = "download",
  messageLink,
  note,
  className,
}: {
  file: FileView;
  /** What the card does when pressed: download (most files) or open (PDF). */
  action?: "download" | "open";
  messageLink?: (() => string) | undefined;
  /** A line under the name, such as why a video shows as a card. */
  note?: ReactNode;
  className?: string;
}) {
  const Icon = FILE_ICONS[fileIconName(file)];
  const short = middleTruncateAttachmentName(file.name, 40);
  // The card itself downloads, or (a PDF) has its own Download button beside its Open.
  const ownDownload = true;
  const ownOpen = action === "open";
  // Under a task's description the overlay also has Remove from task (remove-file.tsx).
  const removable = useRemoveFile() !== null;
  const overlay =
    actionCount(hoverActionSet({ file, link: messageLink !== undefined, ownDownload, ownOpen })) +
    (removable ? 1 : 0);
  return (
    <div
      className={cn(
        ATTACHMENT_GROUP,
        "relative flex w-full max-w-[360px] min-w-0 items-center gap-3 rounded-lg border border-border/80 bg-card px-3 py-2 has-[[data-card-action]:focus-visible]:ring-2 has-[[data-card-action]:focus-visible]:ring-ring hover:bg-accent",
        className,
      )}
      data-attachment=""
      style={overlay > 0 ? { paddingInlineEnd: `${hoverActionsWidth(overlay) + 4}px` } : undefined}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <SharedTooltipTrigger
          label={file.name}
          render={
            <a
              aria-label={fileCardLabel(file, action)}
              className="truncate text-sm leading-5 font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']"
              data-card-action=""
              {...(action === "open"
                ? { href: openUrl(file.id), rel: "noopener", target: "_blank" }
                : { href: downloadUrl(file.id), download: file.name })}
            />
          }
        >
          {short}
        </SharedTooltipTrigger>
        <span className="truncate text-xs leading-4 text-muted-foreground">
          {typeLabel(file)} · {formatFileSize(file.size)}
        </span>
        {note ? <span className="text-xs leading-4 text-muted-foreground">{note}</span> : null}
      </span>
      {action === "open" ? (
        <SharedTooltipTrigger
          label="Download"
          render={
            <Button
              aria-label={`Download ${file.name}`}
              className="relative z-10 shrink-0"
              render={<a download={file.name} href={downloadUrl(file.id)} />}
              size="icon-sm"
              variant="ghost-muted"
            />
          }
        >
          <DownloadIcon aria-hidden="true" />
        </SharedTooltipTrigger>
      ) : null}
      <HoverActions
        file={file}
        messageLink={messageLink}
        ownDownload={ownDownload}
        ownOpen={ownOpen}
      />
    </div>
  );
}

/** A card in the place of a file the malware scan is still checking or has blocked. */
export function ScanCard({
  file,
  state,
}: {
  file: Pick<FileView, "name" | "size" | "type">;
  state: "pending" | "threat";
}) {
  return (
    <div
      className="flex w-full max-w-[360px] min-w-0 items-center gap-3 rounded-lg border border-border/80 bg-card px-3 py-2"
      data-attachment=""
      role="status"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm leading-5 font-medium text-foreground">{file.name}</span>
        <span className="text-xs leading-4 text-muted-foreground">
          {state === "pending" ? "Scanning…" : "This file was blocked by a malware scan."}
        </span>
      </span>
    </div>
  );
}
