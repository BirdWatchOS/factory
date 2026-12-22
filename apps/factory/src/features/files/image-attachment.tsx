// An image in a message. Its box has its final size from the stored width and height before any
// pixel loads, so nothing moves. The box shows the blurred placeholder (ThumbHash), then the
// preview fades in over 150 ms (no fade with reduced motion, or when it is already in the cache).
// A box bigger than the image (a tiny icon, a thin strip) shows the image in its middle at its
// fitted size, on the muted backing. A preview that is still being made for more than 2 s is
// replaced by the original when that is small enough to show; when the preview arrives, the
// original stays on screen until the preview has loaded over it. Animated images show their still preview with a badge and play once they
// scroll into view (up to 5 MB, unless the reader prefers reduced motion); larger ones play on a
// click. Transparent images draw on a light backing in dark mode. A tile is a button that opens
// the viewer.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { PREVIEW_TYPES } from "@birdwatch/factory-backend/lib/fileRules";
import { PlayIcon } from "lucide-react";
import { type CSSProperties, type MouseEvent, useRef, useState } from "react";

import { formatFileSize } from "./file-icons";
import { type FileView, originalUrl, previewUrl } from "./file-urls";
import { ATTACHMENT_GROUP, FULL_ACTIONS_MIN_WIDTH, HoverActions } from "./hover-actions";
import { type Box, singleImageBox } from "./layout";
import { localPreview } from "./local-previews";
import { keepsPlaceholder, placeholderUrl } from "./placeholder";
import { useAfter, useInView } from "./use-in-view";

/** Originals up to this size stand in for a slow preview, and animated ones play on their own. */
export const INLINE_ORIGINAL_BYTES = 5 * 1024 * 1024;

/** "Open image chart.png, 2 of 8, shared by Maya". */
export function imageLabel(name: string, index: number, count: number, by: string): string {
  return count > 1
    ? `Open image ${name}, ${index + 1} of ${count}, shared by ${by}`
    : `Open image ${name}, shared by ${by}`;
}

/** The badge of an animated image: "GIF", or "Animated" for WebP and PNG. */
export function animatedBadge(file: Pick<FileView, "type" | "size">, playing: boolean): string {
  const kind = file.type === "image/gif" ? "GIF" : "Animated";
  return playing || file.size <= INLINE_ORIGINAL_BYTES
    ? kind
    : `${kind} · ${formatFileSize(file.size)}`;
}

/** Which picture the tile shows right now. */
export function tileSource(input: {
  file: Pick<FileView, "id" | "type" | "size" | "preview">;
  local: string | undefined;
  /** The preview has been pending for 2 s. */
  slow: boolean;
}): string | null {
  const { file, local, slow } = input;
  if (local) return local;
  if (file.preview === "ready") return previewUrl(file.id);
  if (slow && PREVIEW_TYPES.has(file.type) && file.size <= INLINE_ORIGINAL_BYTES) {
    return originalUrl(file.id);
  }
  return null;
}

/**
 * One image picture that fades in once it has loaded, unless it was ready at once. `onShown` runs
 * when it is on screen (loaded, or already decoded from the cache).
 */
function FadeImage({
  src,
  alt,
  onShown,
  className,
}: {
  src: string;
  alt: string;
  onShown?: () => void;
  className?: string;
}) {
  const [state, setState] = useState<"loading" | "instant" | "loaded">("loading");
  return (
    <img
      alt={alt}
      className={cn(
        "absolute inset-0 size-full object-cover",
        state === "loading" && "opacity-0",
        state === "loaded" && "transition-opacity duration-150 motion-reduce:transition-none",
        className,
      )}
      decoding="async"
      draggable={false}
      loading="lazy"
      onLoad={() => {
        setState((current) => (current === "loading" ? "loaded" : current));
        onShown?.();
      }}
      ref={(image) => {
        // Already decoded from the cache when it mounts: no fade.
        if (image?.complete && image.naturalWidth > 0) {
          setState((current) => (current === "loading" ? "instant" : current));
          onShown?.();
        }
      }}
      src={src}
    />
  );
}

/**
 * The pictures to draw, bottom first: the last one that finished loading stays under a new source
 * until that one has loaded too, so a swap (the original, then the preview) never flashes back
 * to the placeholder.
 */
export function pictureStack(src: string | null, settled: string | null): string[] {
  if (!src) return settled ? [settled] : [];
  return settled && settled !== src ? [settled, src] : [src];
}

export interface ImageTileProps {
  file: FileView;
  /** The accessible name of the tile's button. */
  label: string;
  onOpen: (opener: HTMLElement) => void;
  messageLink?: (() => string) | undefined;
  /** Its box: a fixed size, or a share of a justified row (flex). */
  style: CSSProperties;
  /** The box's size at full width, in px (layout.ts). */
  box: Box;
  /**
   * The image inside the box, as shares of its width and height (layout.ts imageInBox): less
   * than 1 when the box is wider or taller than the image, which then sits in the middle.
   */
  picture?: Box;
  /** Show the Download, Open and Copy link overlay. */
  actions?: boolean;
  className?: string;
}

export function ImageTile({
  file,
  label,
  onOpen,
  messageLink,
  style,
  box,
  picture = { width: 1, height: 1 },
  actions = true,
  className,
}: ImageTileProps) {
  const frame = useRef<HTMLDivElement>(null);
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const near = useInView(frame);
  const pending = file.preview === "pending";
  const slow = useAfter(pending && near, 2000);
  const spinner = useAfter(pending && near, 1000);
  const [play, setPlay] = useState(false);
  const [settled, setSettled] = useState<string | null>(null);
  const local = localPreview(file.id);
  const placeholder = placeholderUrl(file.placeholder);
  const src = tileSource({ file, local, slow });
  const animated = file.animated && !local;
  const autoPlays = !reduceMotion && file.size <= INLINE_ORIGINAL_BYTES;
  const playing = animated && (play || (autoPlays && near));
  const original = playing && src !== originalUrl(file.id) ? originalUrl(file.id) : null;
  const fills = picture.width >= 1 && picture.height >= 1;

  const open = (event: MouseEvent<HTMLButtonElement>) => onOpen(event.currentTarget);

  return (
    <div
      className={cn(
        ATTACHMENT_GROUP,
        "relative min-w-0 shrink-0 overflow-hidden rounded-lg bg-muted",
        file.hasAlpha && "dark:bg-neutral-100 dark:ring-1 dark:ring-border/40",
        className,
      )}
      data-attachment=""
      ref={frame}
      style={style}
    >
      <button
        aria-label={label}
        className="absolute inset-0 size-full cursor-zoom-in rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={open}
        type="button"
      >
        <span
          className={cn("absolute", fills ? "inset-0" : "inset-0 m-auto")}
          data-picture=""
          style={{
            ...(fills
              ? {}
              : { width: `${picture.width * 100}%`, height: `${picture.height * 100}%` }),
            ...(placeholder && keepsPlaceholder(file.hasAlpha, settled !== null)
              ? { backgroundImage: `url("${placeholder}")`, backgroundSize: "cover" }
              : {}),
          }}
        >
          {pictureStack(src, settled).map((source) => (
            <FadeImage
              alt={source === src ? file.name : ""}
              key={source}
              onShown={source === src ? () => setSettled(source) : undefined}
              src={source}
            />
          ))}
          {original ? <FadeImage alt="" key={original} src={original} /> : null}
        </span>
        {!src && !settled && !placeholder && spinner ? (
          <span className="absolute inset-0 flex items-center justify-center">
            <Spinner size="xs" tone="muted" />
          </span>
        ) : null}
      </button>
      {animated ? (
        <span className="pointer-events-none absolute start-1.5 bottom-1.5 rounded bg-black/65 px-1 text-2xs leading-4 font-medium text-white">
          {animatedBadge(file, playing)}
        </span>
      ) : null}
      {animated && !playing && !autoPlays && !reduceMotion ? (
        <button
          aria-label={`Play ${file.name}, ${formatFileSize(file.size)}`}
          className="absolute start-1/2 top-1/2 flex size-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={() => setPlay(true)}
          type="button"
        >
          <PlayIcon aria-hidden="true" className="size-4" />
        </button>
      ) : null}
      {actions ? (
        <HoverActions
          file={file}
          messageLink={messageLink}
          narrow={box.width < FULL_ACTIONS_MIN_WIDTH}
        />
      ) : null}
    </div>
  );
}

/** A message's only image, in its own box (layout.ts singleImageBox). */
export function SingleImage({
  file,
  by,
  onOpen,
  messageLink,
}: {
  file: FileView;
  /** Who shared it, by name. */
  by: string;
  onOpen: (index: number, opener: HTMLElement) => void;
  messageLink?: (() => string) | undefined;
}) {
  const box = singleImageBox(file);
  return (
    <ImageTile
      box={box}
      file={file}
      label={imageLabel(file.name, 0, 1, by)}
      messageLink={messageLink}
      onOpen={(opener) => onOpen(0, opener)}
      picture={{ width: box.image.width / box.width, height: box.image.height / box.height }}
      style={{
        width: `${box.width}px`,
        maxWidth: "100%",
        aspectRatio: `${box.width} / ${box.height}`,
      }}
    />
  );
}
