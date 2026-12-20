// The small overlay at the top right of every inline image, video, text card and file card:
// Download, Open (the file at full size) and Copy link (the message's address, the same one the
// message menu copies). It shows on hover and when anything in the attachment has keyboard focus;
// on touch screens it stays hidden, and the viewer offers the same actions.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { DownloadIcon, ExternalLinkIcon, LinkIcon } from "lucide-react";

import { CopyButton } from "~/components/copy-button";

import { downloadUrl, type FileView, openUrl } from "./file-urls";

/** The group class an attachment's frame carries, so the overlay shows on its hover and focus. */
export const ATTACHMENT_GROUP = "group/attachment";

/** The accessible names of the three actions, for one file. */
export function hoverActionLabels(name: string): { download: string; open: string; copy: string } {
  return {
    download: `Download ${name}`,
    open: `Open ${name}`,
    copy: "Copy link to message",
  };
}

export function HoverActions({
  file,
  messageLink,
  open = true,
  className,
}: {
  file: Pick<FileView, "id" | "name">;
  /** The message's address; without it there is no Copy link (a message not stored yet). */
  messageLink?: (() => string) | undefined;
  /** Offer Open (false where the card's own action already opens the file). */
  open?: boolean;
  className?: string;
}) {
  const labels = hoverActionLabels(file.name);
  return (
    <div
      className={cn(
        "absolute end-1 top-1 z-10 flex items-center gap-0.5 rounded-md bg-background/90 p-0.5 opacity-0 shadow-xs transition-opacity duration-100 group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100 pointer-coarse:hidden motion-reduce:transition-none",
        className,
      )}
      data-attachment-actions=""
    >
      <SharedTooltipTrigger
        label="Download"
        render={
          <Button
            aria-label={labels.download}
            render={<a download={file.name} href={downloadUrl(file.id)} />}
            size="icon-xs"
            variant="ghost-muted"
          />
        }
      >
        <DownloadIcon aria-hidden="true" className="size-3" />
      </SharedTooltipTrigger>
      {open ? (
        <SharedTooltipTrigger
          label="Open"
          render={
            <Button
              aria-label={labels.open}
              render={<a href={openUrl(file.id)} rel="noopener" target="_blank" />}
              size="icon-xs"
              variant="ghost-muted"
            />
          }
        >
          <ExternalLinkIcon aria-hidden="true" className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
      {messageLink ? <CopyButton icon={LinkIcon} label={labels.copy} value={messageLink} /> : null}
    </div>
  );
}
