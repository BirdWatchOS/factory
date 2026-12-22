// The upload tray: one row of chips at the top of a composer's body, above the text, scrolling
// sideways inside the composer when full. Images and videos show as 64 px tiles of the local copy;
// other files as a chip with their kind icon, name and size. While a file uploads, a 3 px bar runs
// along the chip's bottom edge (file chips also say "45% · about 2 min left"; a tile says
// "Waiting", "Starting…" or "Waiting for connection" over its picture); its X cancels the upload,
// and focus moves to the next chip's X (or the text when none is left). A failed chip says why
// and offers Retry. The chips are a list labelled "Attachments". A waiting send's row shows its
// chips read-only: no X and no Retry on the chips (the row has Cancel and Retry).
// After t3code@cba2f06 apps/web/src/components/chat/ComposerAttachmentStrip.tsx
// (ComposerAttachmentMediaRow and ComposerAttachmentFileList).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { middleTruncateAttachmentName } from "@birdwatch/factory-ui/src/vendor/t3code/components/composerInlineChip";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import { prepareVideoFirstFrame } from "@birdwatch/factory-ui/src/vendor/t3code/lib/videoFirstFrame";
import { CircleAlertIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useMe } from "~/data/queries";

import { FILE_ICONS, fileIconName, formatDuration, formatFileSize } from "./file-icons";
import { previewUrl } from "./file-urls";
import { openViewer } from "./media-viewer-store";
import { progressText } from "./upload";
import { inFlight, type UploadItem, uploads, useUploads } from "./upload-store";

/** What a chip says under its name. */
export function chipStatus(item: UploadItem, now: number): string {
  switch (item.status) {
    case "waiting":
      return "Waiting";
    case "offline":
      return "Waiting for connection";
    case "uploading":
      return item.startedAt === null
        ? "Starting…"
        : progressText({
            loaded: item.loaded,
            size: item.size,
            startedAt: item.startedAt,
            samples: item.samples,
            now,
          });
    case "failed":
      return item.error ?? "Upload failed. Retry.";
    case "ready":
      return formatFileSize(item.size);
  }
}

/** What a tile says over its picture: only while it waits or starts, not while bytes go. */
export function tileStatus(item: UploadItem, now: number): string | null {
  if (item.status === "waiting" || item.status === "offline") return chipStatus(item, now);
  if (item.status === "uploading" && item.startedAt === null) return chipStatus(item, now);
  return null;
}

/** The X's label: cancel while it uploads, remove once done. */
export function removeLabel(item: Pick<UploadItem, "status" | "name">): string {
  return inFlight(item) ? `Cancel upload of ${item.name}` : `Remove ${item.name}`;
}

/** Whether a chip shows as a tile of the picture: an image or video with something to draw. */
function showsTile(item: UploadItem): boolean {
  if (item.status === "failed") return false;
  const kind = item.type.split("/", 1)[0];
  if (kind === "video") return item.localUrl !== null;
  if (kind !== "image") return false;
  return item.localUrl !== null || item.fileId !== null;
}

/** The bar along a chip's bottom edge, clipped to its rounded corners. */
function ProgressBar({ item, now }: { item: UploadItem; now: number }) {
  const percent = item.size > 0 ? Math.round((item.loaded / item.size) * 100) : 0;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
      <div
        aria-label={`Uploading ${item.name}`}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={percent}
        aria-valuetext={chipStatus(item, now)}
        className="absolute inset-x-0 bottom-0 h-[3px] bg-foreground/10"
        role="progressbar"
      >
        <div
          className="h-full bg-primary transition-[width] duration-200 motion-reduce:transition-none"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Removes a chip, then moves focus to the next chip's X, the one before, or the text when the
 * tray is empty, so a keyboard user never lands on the page's start.
 */
function removeAndRefocus(item: UploadItem, button: HTMLElement) {
  const row = button.closest("li");
  const neighbour = (
    row?.nextElementSibling ?? row?.previousElementSibling
  )?.querySelector<HTMLElement>("[data-remove-chip]");
  const editor = button
    .closest("form, [role='dialog']")
    ?.querySelector<HTMLElement>("[contenteditable='true']");
  uploads.remove(item.localId);
  (neighbour ?? editor)?.focus();
}

function RemoveButton({ item }: { item: UploadItem }) {
  const label = removeLabel(item);
  return (
    <button
      aria-label={label}
      className="absolute end-1 top-1 z-10 flex size-6 items-center justify-center rounded-full bg-background/90 text-muted-foreground shadow-xs ring-1 ring-border/60 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:size-11"
      data-remove-chip=""
      onClick={(event) => removeAndRefocus(item, event.currentTarget)}
      title={label}
      type="button"
    >
      <XIcon aria-hidden="true" className="size-3.5" />
    </button>
  );
}

function Tile({
  item,
  now,
  onOpen,
  readOnly,
}: {
  item: UploadItem;
  now: number;
  onOpen: (opener: HTMLElement) => void;
  readOnly: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const video = item.type.startsWith("video/");
  const src = item.localUrl ?? (item.fileId ? previewUrl(item.fileId) : null);
  const canOpen = item.status === "ready" && item.view !== null && !video;
  const Icon = FILE_ICONS[fileIconName(item)];
  const picture =
    src === null || broken ? (
      <Icon aria-hidden="true" className="size-6 text-muted-foreground" />
    ) : video ? (
      <video
        aria-hidden="true"
        className="size-full object-cover"
        muted
        onLoadedMetadata={(event) => prepareVideoFirstFrame(event.currentTarget)}
        playsInline
        preload="metadata"
        src={src}
      />
    ) : (
      <img
        alt={item.name}
        className="size-full object-cover"
        decoding="async"
        draggable={false}
        onError={() => setBroken(true)}
        src={src}
      />
    );
  const status = tileStatus(item, now);
  // Only the picture is clipped, so the X's touch area can reach past the tile's corner.
  return (
    <div className="relative size-16 shrink-0 rounded-lg border border-border/80 bg-muted">
      <div className="size-full overflow-hidden rounded-[inherit]">
        {canOpen ? (
          <button
            aria-label={`Open image ${item.name}`}
            className="flex size-full cursor-zoom-in items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={(event) => onOpen(event.currentTarget)}
            type="button"
          >
            {picture}
          </button>
        ) : (
          <div
            aria-label={item.name}
            className="flex size-full items-center justify-center"
            role="img"
          >
            {picture}
          </div>
        )}
      </div>
      {status ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 rounded-b-[inherit] bg-black/65 px-1 pt-0.5 pb-1.5 text-center text-[10px] leading-3 text-white"
        >
          {status}
        </span>
      ) : video && item.durationMs !== null ? (
        <span className="pointer-events-none absolute start-1 bottom-1.5 rounded bg-black/65 px-1 text-[10px] leading-4 text-white tabular-nums">
          {formatDuration(item.durationMs)}
        </span>
      ) : null}
      {inFlight(item) ? <ProgressBar item={item} now={now} /> : null}
      {readOnly ? null : <RemoveButton item={item} />}
    </div>
  );
}

function FileChip({ item, now, readOnly }: { item: UploadItem; now: number; readOnly: boolean }) {
  const Icon = FILE_ICONS[fileIconName(item)];
  const failed = item.status === "failed";
  return (
    <div
      className={cn(
        "relative flex h-16 w-60 max-w-60 shrink-0 items-center gap-2.5 rounded-lg border bg-background ps-2.5",
        readOnly ? "pe-2.5" : "pe-8",
        failed ? "border-destructive/70" : "border-border/80",
      )}
    >
      {failed ? (
        <CircleAlertIcon
          aria-hidden="true"
          className="size-5 shrink-0 text-destructive-foreground"
        />
      ) : (
        <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-xs font-medium text-foreground" title={item.name}>
          {middleTruncateAttachmentName(item.name, 30)}
        </span>
        <span
          className={cn(
            "truncate text-2xs tabular-nums",
            failed ? "text-destructive-foreground" : "text-muted-foreground",
          )}
          title={failed ? (item.error ?? undefined) : undefined}
        >
          {chipStatus(item, now)}
        </span>
      </div>
      {failed && item.retryable && !readOnly ? (
        <Button
          className="shrink-0"
          onClick={() => uploads.retry(item.localId)}
          size="xs"
          type="button"
          variant="outline"
        >
          <RotateCcwIcon aria-hidden="true" />
          Retry
        </Button>
      ) : null}
      {inFlight(item) ? <ProgressBar item={item} now={now} /> : null}
      {readOnly ? null : <RemoveButton item={item} />}
    </div>
  );
}

/** A composer's chips; nothing when it has none. `readOnly`: a waiting send's, with no X. */
export function AttachmentTray({
  composer,
  className,
  readOnly = false,
}: {
  composer: string;
  className?: string;
  readOnly?: boolean;
}) {
  const items = useUploads(composer);
  const me = useMe();
  const ticking = items.some((item) => item.status === "uploading");
  const second = useNowSecond();
  // Time left is worked out against the clock, which only moves while an upload runs.
  const now = ticking ? second : 0;
  if (items.length === 0) return null;
  const images = items.filter(
    (item) => item.status === "ready" && item.view !== null && item.type.startsWith("image/"),
  );
  const open = (item: UploadItem, opener: HTMLElement) => {
    const gallery = images.map((each) => ({ file: each.view!, author: me.actor, at: Date.now() }));
    openViewer(
      gallery,
      images.findIndex((each) => each.localId === item.localId),
      opener,
    );
  };
  return (
    <ul
      aria-label="Attachments"
      className={cn(
        "-mx-1.5 flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain px-1.5 pt-1.5 pb-2 scrollbar-thin",
        className,
      )}
    >
      {items.map((item) => (
        <li className="shrink-0" key={item.localId}>
          {showsTile(item) ? (
            <Tile
              item={item}
              now={now}
              onOpen={(opener) => open(item, opener)}
              readOnly={readOnly}
            />
          ) : (
            <FileChip item={item} now={now} readOnly={readOnly} />
          )}
        </li>
      ))}
    </ul>
  );
}
