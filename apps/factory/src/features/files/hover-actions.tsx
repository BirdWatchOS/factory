// The small overlay at the top right of every inline image, video, audio card and file card:
// Download, Open (the file page in a new tab, for the files it shows: opensOnFilePage) and
// Copy link (the message's address, the same one the message menu copies). It shows on hover and
// when anything in the attachment has keyboard focus; on touch screens it stays hidden, and the
// viewer offers the same actions. A tile too narrow for all three shows Download only. Under a
// task's description it also has "Remove from task" (remove-file.tsx), which touch screens show
// too.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { DownloadIcon, ExternalLinkIcon, LinkIcon } from "lucide-react";

import { CopyButton } from "~/components/copy-button";

import { downloadUrl, type FileView, openUrl, opensOnFilePage } from "./file-urls";
import { RemoveFileButton, useRemoveFile } from "./remove-file";

/** The group class an attachment's frame carries, so the overlay shows on its hover and focus. */
export const ATTACHMENT_GROUP = "group/attachment";

/** One button (icon-xs) and the gap after it, and the overlay's padding and inset, in px. */
const BUTTON_PX = 24;
const BUTTON_GAP_PX = 2;
const FRAME_PX = 2 * 2 + 4;

/** The room the overlay takes from the attachment's end edge, with `buttons` buttons. */
export function hoverActionsWidth(buttons: number): number {
  if (buttons <= 0) return 0;
  return FRAME_PX + buttons * BUTTON_PX + (buttons - 1) * BUTTON_GAP_PX;
}

/** The narrowest tile that shows every action; narrower tiles show Download only. */
export const FULL_ACTIONS_MIN_WIDTH = hoverActionsWidth(3) + 4;

/** The accessible names of the three actions, for one file. */
export function hoverActionLabels(name: string): { download: string; open: string; copy: string } {
  return {
    download: `Download ${name}`,
    open: `Open ${name}`,
    copy: "Copy link to message",
  };
}

/** Which actions the overlay offers for a file. */
export function hoverActionSet(input: {
  file: Pick<FileView, "type" | "name" | "preview">;
  /** The message's address is known (Copy link). */
  link: boolean;
  /** The attachment's own control already downloads or opens the file. */
  ownDownload?: boolean | undefined;
  ownOpen?: boolean | undefined;
  /** The tile is narrower than FULL_ACTIONS_MIN_WIDTH. */
  narrow?: boolean | undefined;
}): { download: boolean; open: boolean; copy: boolean } {
  const { file, link, ownDownload = false, ownOpen = false, narrow = false } = input;
  if (narrow) return { download: true, open: false, copy: false };
  return { download: !ownDownload, open: !ownOpen && opensOnFilePage(file), copy: link };
}

/** How many buttons an action set shows. */
export function actionCount(set: { download: boolean; open: boolean; copy: boolean }): number {
  return Number(set.download) + Number(set.open) + Number(set.copy);
}

export function HoverActions({
  file,
  messageLink,
  ownDownload,
  ownOpen,
  narrow,
  className,
}: {
  file: Pick<FileView, "id" | "name" | "type" | "preview">;
  /** The message's address; without it there is no Copy link (a message not stored yet). */
  messageLink?: (() => string) | undefined;
  /** The card's own control already downloads the file: no Download here. */
  ownDownload?: boolean;
  /** The card's own control already opens the file: no Open here. */
  ownOpen?: boolean;
  /** Too narrow for every action: Download only. */
  narrow?: boolean;
  className?: string;
}) {
  const labels = hoverActionLabels(file.name);
  const removable = useRemoveFile() !== null;
  const set = hoverActionSet({
    file,
    link: messageLink !== undefined,
    ownDownload,
    ownOpen,
    narrow,
  });
  if (actionCount(set) === 0 && !removable) return null;
  // On a touch screen only Remove shows: the viewer offers the rest.
  const touchHidden = removable ? "pointer-coarse:hidden" : undefined;
  return (
    <div
      className={cn(
        "absolute end-1 top-1 z-10 flex items-center gap-0.5 rounded-md bg-background/90 p-0.5 opacity-0 shadow-xs transition-opacity duration-100 group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100 motion-reduce:transition-none",
        removable ? "pointer-coarse:opacity-100" : "pointer-coarse:hidden",
        className,
      )}
      data-attachment-actions=""
    >
      {set.download ? (
        <SharedTooltipTrigger
          label="Download"
          render={
            <Button
              aria-label={labels.download}
              className={touchHidden}
              render={<a download={file.name} href={downloadUrl(file.id)} />}
              size="icon-xs"
              variant="ghost-muted"
            />
          }
        >
          <DownloadIcon aria-hidden="true" className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
      {set.open ? (
        <SharedTooltipTrigger
          label="Open"
          render={
            <Button
              aria-label={labels.open}
              className={touchHidden}
              render={<a href={openUrl(file.id)} rel="noopener" target="_blank" />}
              size="icon-xs"
              variant="ghost-muted"
            />
          }
        >
          <ExternalLinkIcon aria-hidden="true" className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
      {set.copy && messageLink ? (
        <span className={cn("inline-flex", touchHidden)}>
          <CopyButton icon={LinkIcon} label={labels.copy} value={messageLink} />
        </span>
      ) : null}
      <RemoveFileButton file={file} />
    </div>
  );
}
