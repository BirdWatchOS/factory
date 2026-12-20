// One file as a compact row, for the Files list, the channel details' Files section and a task's
// "Shared in the chat": a 32 px thumbnail (the preview over its blurred placeholder) or the kind
// icon, the name, and its size, who shared it, where (in "All") and when. The row's main part
// opens the file: an image in the viewer with the listed images as its gallery, any other file on
// the file page in a new tab. The Files list adds Open in thread and Download. And the Images
// filter's grid of 96 px tiles.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { DownloadIcon, MessageSquareTextIcon } from "lucide-react";
import type { ReactNode } from "react";

import { authorDisplay } from "~/components/actor-name";
import { RelativeTime } from "~/components/time";

import { FILE_ICONS, fileIconName, formatFileSize } from "./file-icons";
import { downloadUrl, type FileView, openUrl, previewUrl } from "./file-urls";
import { placeLabel, rowLabel } from "./files-list-model";
import { localPreview } from "./local-previews";
import { keepsPlaceholder, placeholderUrl } from "./placeholder";
import type { FileRow } from "./queries";

/**
 * The marker of each row or tile (its value: the row's key, when given), of its main part, for
 * arrow-key movement, and of its Open in thread button, for focus on Back.
 */
export const FILE_ITEM = "data-file-item";
export const FILE_ITEM_MAIN = "data-file-item-main";
export const FILE_ITEM_THREAD = "data-file-item-thread";

/** The preview of an image (or the tab's own copy), else null. */
function pictureOf(file: FileView): string | null {
  return localPreview(file.id) ?? (file.preview === "ready" ? previewUrl(file.id) : null);
}

/** A square thumbnail: an image's preview over its placeholder, or the file's kind icon. */
export function FileThumb({
  file,
  image,
  className,
}: {
  file: FileView;
  /** The file shows as an image (it has or will get a preview). */
  image: boolean;
  className?: string;
}) {
  const src = image ? pictureOf(file) : null;
  const placeholder = image ? placeholderUrl(file.placeholder) : null;
  if (!image) {
    const Icon = FILE_ICONS[fileIconName(file)];
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground",
          className,
        )}
      >
        <Icon className="size-4" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block size-8 shrink-0 overflow-hidden rounded-md bg-muted bg-cover ring-1 ring-border/40",
        file.hasAlpha && "dark:bg-neutral-100",
        className,
      )}
      style={
        placeholder && keepsPlaceholder(file.hasAlpha, src !== null)
          ? { backgroundImage: `url("${placeholder}")` }
          : undefined
      }
    >
      {src ? (
        <img
          alt=""
          className="size-full object-cover"
          decoding="async"
          draggable={false}
          loading="lazy"
          src={src}
        />
      ) : null}
    </span>
  );
}

export function FileRowItem({
  row,
  names,
  image,
  showPlace = false,
  onOpenImage,
  onOpenInThread,
  download = false,
  itemKey,
}: {
  row: FileRow;
  names: ReadonlyMap<string, string>;
  /** The file shows as an image: the row opens the viewer. */
  image: boolean;
  /** Show where it was shared (the "All" scope). */
  showPlace?: boolean;
  /** Opens the viewer on this image; the opener gets focus back. */
  onOpenImage?: ((opener: HTMLElement) => void) | undefined;
  /** Shows the Open in thread button. */
  onOpenInThread?: (() => void) | undefined;
  /** Shows the Download button. */
  download?: boolean;
  /** The row's key, on its FILE_ITEM marker, so the list can find it again. */
  itemKey?: string;
}) {
  const { file, message } = row;
  const by = authorDisplay(message.author.actor, names).name;
  const place = showPlace ? placeLabel(message.channel) : undefined;
  const label = rowLabel({ name: file.name, size: file.size, by, place });
  const body: ReactNode = (
    <>
      <FileThumb file={file} image={image} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{file.name}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span className="shrink-0 tabular-nums">{formatFileSize(file.size)}</span>
          <span aria-hidden="true">·</span>
          <span className="min-w-0 truncate">{by}</span>
          {place ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="min-w-0 truncate">{place}</span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <RelativeTime at={message.createdAt} className="shrink-0" tooltip={false} />
        </span>
      </span>
    </>
  );
  const mainClass =
    "flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <li className="flex min-w-0 items-center gap-0.5" {...{ [FILE_ITEM]: itemKey ?? "" }}>
      {image && onOpenImage ? (
        <button
          aria-label={`Open image ${label}`}
          className={cn(mainClass, "cursor-zoom-in")}
          onClick={(event) => onOpenImage(event.currentTarget)}
          type="button"
          {...{ [FILE_ITEM_MAIN]: "" }}
        >
          {body}
        </button>
      ) : (
        <a
          aria-label={`Open ${label}`}
          className={mainClass}
          href={openUrl(file.id)}
          rel="noopener"
          target="_blank"
          {...{ [FILE_ITEM_MAIN]: "" }}
        >
          {body}
        </a>
      )}
      {onOpenInThread ? (
        <SharedTooltipTrigger
          label="Open in thread"
          render={
            <Button
              aria-label={`Open ${file.name} in thread`}
              onClick={onOpenInThread}
              size="icon-sm"
              type="button"
              variant="ghost-muted"
              {...{ [FILE_ITEM_THREAD]: "" }}
            />
          }
        >
          <MessageSquareTextIcon aria-hidden="true" className="size-4" />
        </SharedTooltipTrigger>
      ) : null}
      {download ? (
        <SharedTooltipTrigger
          label="Download"
          render={
            <Button
              aria-label={`Download ${file.name}`}
              render={<a download={file.name} href={downloadUrl(file.id)} />}
              size="icon-sm"
              variant="ghost-muted"
            />
          }
        >
          <DownloadIcon aria-hidden="true" className="size-4" />
        </SharedTooltipTrigger>
      ) : null}
    </li>
  );
}

/** One tile of the Images grid: 96 px, opening the viewer (or the file page, for no preview). */
export function FileTile({
  row,
  label,
  image,
  onOpenImage,
}: {
  row: FileRow;
  /** "Open image chart.png, 2 of 8, shared by Maya". */
  label: string;
  image: boolean;
  onOpenImage: (opener: HTMLElement) => void;
}) {
  const className =
    "block size-24 overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <li {...{ [FILE_ITEM]: "" }}>
      {image ? (
        <button
          aria-label={label}
          className={cn(className, "cursor-zoom-in")}
          onClick={(event) => onOpenImage(event.currentTarget)}
          type="button"
          {...{ [FILE_ITEM_MAIN]: "" }}
        >
          <FileThumb className="size-24" file={row.file} image />
        </button>
      ) : (
        <a
          aria-label={`Open ${row.file.name}`}
          className={className}
          href={openUrl(row.file.id)}
          rel="noopener"
          target="_blank"
          {...{ [FILE_ITEM_MAIN]: "" }}
        >
          <FileThumb className="size-24 [&_svg]:size-8" file={row.file} image={false} />
        </a>
      )}
    </li>
  );
}
