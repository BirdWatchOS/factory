// The full-screen image viewer: one host in the board shell, opened from media-viewer-store.ts.
// Its Open goes to the file page (file-page.tsx), which draws the image with the same ViewerImage.
// It uses the copied media dialog (DialogPopup variant="media", its black backdrop) and the
// copied media-close and media-navigation buttons. The top bar names the file, its place in the
// gallery ("2 of 5"), who shared it and when, with Download, Open, a background switch for
// transparent images, and Close. It shows the preview at once, then swaps to the original once it
// has decoded when that is an image the browser shows and up to 20 MB. While a preview is still
// being made and the original can't stand in, it shows the blurred placeholder with a spinner;
// the page's refetch brings the ready preview in (syncViewerFiles). Zoom with the wheel, a
// pinch or a double click, drag to pan, up to 8x (react-zoom-pan-pinch). Keys: ← and → move,
// + or = zoom in, - zoom out, 0 fit, Esc closes. At phone width the arrows sit at the bottom, and
// when not zoomed a swipe moves between images and a swipe down closes. Focus stays inside while
// it is open and goes back to the tile that opened it.
// After t3code@cba2f06 apps/web/src/components/chat/ExpandedImageDialog.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { PREVIEW_TYPES } from "@birdwatch/factory-backend/lib/fileRules";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  Grid2x2Icon,
  MoonIcon,
  SunIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  type ReactZoomPanPinchRef,
  TransformComponent,
  TransformWrapper,
} from "react-zoom-pan-pinch";

import { authorDisplay } from "~/components/actor-name";
import { useActorNames } from "~/features/chat/queries";
import { formatFull, useTimeZone } from "~/lib/time";

import { downloadUrl, openUrl, originalUrl, previewUrl } from "./file-urls";
import { localPreview } from "./local-previews";
import { placeholderUrl } from "./placeholder";
import {
  closeViewer,
  stepViewer,
  swipeAction,
  useMediaViewer,
  type ViewerAction,
  viewerAnnouncement,
  type ViewerItem,
  viewerKeyAction,
} from "./media-viewer-store";

/** Originals up to this size replace the preview in the viewer. */
export const VIEWER_ORIGINAL_BYTES = 20 * 1024 * 1024;

/**
 * Where the viewer starts: the tab's own copy, the preview, or the original while it has none.
 * `first` is null while the preview is still being made and the original is too big or not a
 * type the browser shows: the viewer shows the placeholder until a refetch brings the preview.
 */
export function viewerSources(
  file: ViewerItem["file"],
  local: string | undefined,
): { first: string | null; better: string | null } {
  const original =
    PREVIEW_TYPES.has(file.type) && file.size <= VIEWER_ORIGINAL_BYTES
      ? originalUrl(file.id)
      : null;
  if (local) return { first: local, better: null };
  if (file.preview === "ready") return { first: previewUrl(file.id), better: original };
  return { first: original, better: null };
}

/** What a transparent image is drawn on; the background button steps through them. */
export type Backdrop = "dark" | "light" | "checker";
const BACKDROPS: Backdrop[] = ["dark", "light", "checker"];
export const BACKDROP_LABEL: Record<Backdrop, string> = {
  dark: "Dark background",
  light: "Light background",
  checker: "Checkerboard background",
};

/** The background after `backdrop`, and the icon of the button that switches to it. */
export function nextBackdrop(backdrop: Backdrop): { next: Backdrop; Icon: typeof SunIcon } {
  const next = BACKDROPS[(BACKDROPS.indexOf(backdrop) + 1) % BACKDROPS.length]!;
  return {
    next,
    Icon: backdrop === "dark" ? SunIcon : backdrop === "light" ? Grid2x2Icon : MoonIcon,
  };
}

/** The blurred placeholder and a spinner, at the image's shape, while there is nothing to show. */
function ViewerPlaceholder({ file }: { file: ViewerItem["file"] }) {
  const placeholder = placeholderUrl(file.placeholder);
  const ratio = file.width && file.height ? file.width / file.height : 4 / 3;
  return (
    <div
      className="relative flex items-center justify-center overflow-hidden rounded-sm bg-white/5"
      data-viewer-placeholder=""
      style={{
        aspectRatio: `${ratio}`,
        width: `min(var(--media-width), calc(var(--media-height) * ${ratio}), ${file.width ?? 480}px)`,
        ...(placeholder
          ? { backgroundImage: `url("${placeholder}")`, backgroundSize: "cover" }
          : {}),
      }}
    >
      <Spinner size="lg" />
    </div>
  );
}

/**
 * The picture of one file: the first source at once, the better one when it has decoded. It fits
 * inside --media-width and --media-height, which its container sets. The viewer and the file page
 * both draw images with it.
 */
export function ViewerImage({ file, backdrop }: { file: ViewerItem["file"]; backdrop: Backdrop }) {
  const { first, better } = viewerSources(file, localPreview(file.id));
  const [shown, setShown] = useState(first);
  useEffect(() => {
    if (!better) return;
    let live = true;
    const image = new Image();
    image.decoding = "async";
    image.src = better;
    image
      .decode()
      .then(() => {
        if (live) setShown(better);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [better]);
  if (!shown) return <ViewerPlaceholder file={file} />;
  return (
    <img
      alt={file.name}
      className={cn(
        "block max-h-[var(--media-height)] max-w-[var(--media-width)] rounded-sm object-contain select-none",
        backdrop === "light" && "bg-white",
        backdrop === "checker" &&
          "bg-white bg-[conic-gradient(#d4d4d4_90deg,transparent_90deg_180deg,#d4d4d4_180deg_270deg,transparent_270deg)] bg-[length:16px_16px]",
      )}
      draggable={false}
      src={shown}
    />
  );
}

export function MediaViewerHost() {
  const open = useMediaViewer((state) => state.open);
  if (!open) return null;
  return <MediaViewer index={open.index} items={open.items} />;
}

function MediaViewer({ items, index }: { items: ViewerItem[]; index: number }) {
  const names = useActorNames();
  const zone = useTimeZone();
  const zoom = useRef<ReactZoomPanPinchRef>(null);
  const scale = useRef(1);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const emptyPress = useRef(false);
  const [backdrop, setBackdrop] = useState<Backdrop>("dark");
  const item = items[index]!;
  const count = items.length;
  const author = authorDisplay(item.author, names).name;

  const close = () => closeViewer((change) => flushSync(change));
  const act = (action: ViewerAction) => {
    if (action === "close") close();
    else if (action === "prev" || action === "next") {
      if (count > 1) stepViewer(action === "prev" ? -1 : 1);
    } else if (action === "zoomIn") zoom.current?.zoomIn(0.5);
    else if (action === "zoomOut") zoom.current?.zoomOut(0.5);
    else zoom.current?.resetTransform();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.target instanceof HTMLVideoElement) return;
    // Buttons and links keep Enter and Space; Esc belongs to the dialog.
    if (event.key === "Escape") return;
    const action = keyAction(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    act(action);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch") return;
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    drag.current = null;
    if (!start || start.id !== event.pointerId) return;
    const action = swipeAction({
      dx: event.clientX - start.x,
      dy: event.clientY - start.y,
      zoomed: scale.current > 1.01,
    });
    if (action) act(action);
  };

  const { next: backdropAfter, Icon: BackdropIcon } = nextBackdrop(backdrop);

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) close();
      }}
      open
    >
      <DialogPopup
        bottomStickOnMobile={false}
        className="row-start-1 h-full max-h-[100dvh] w-full max-w-full items-center justify-center overflow-visible [--media-height:calc(100dvh-8rem)] [--media-width:100vw] sm:max-h-[92vh] sm:w-[92vw] sm:max-w-[92vw] sm:[--media-height:calc(92vh-6rem)] sm:[--media-width:calc(92vw-96px)]"
        initialFocus={closeButton}
        mediaControlsPlacement="inside"
        onClick={(event) => {
          // A press that starts and ends on the empty area around the image closes the viewer.
          if (emptyPress.current && event.target === event.currentTarget) close();
          emptyPress.current = false;
        }}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          emptyPress.current = event.target === event.currentTarget;
        }}
        showCloseButton={false}
        variant="media"
      >
        <DialogTitle className="sr-only">Image viewer</DialogTitle>
        {/* A dark fade behind the top bar keeps the name and buttons readable over any page:
            the copied media backdrop is 75% black. */}
        <div className="absolute inset-x-0 top-0 z-20 flex min-w-0 items-center gap-2 bg-linear-to-b from-black/85 via-black/60 to-transparent px-2 pt-2 pb-6 text-white">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium">{item.file.name}</span>
            <span className="truncate text-xs text-white/70">
              {count > 1 ? `${index + 1} of ${count} · ` : ""}
              {author} · {formatFull(item.at, zone)}
            </span>
          </div>
          <SharedTooltipTrigger
            label="Download"
            render={
              <Button
                aria-label={`Download ${item.file.name}`}
                render={<a download={item.file.name} href={downloadUrl(item.file.id)} />}
                size="icon"
                variant="media-close"
              />
            }
          >
            <DownloadIcon aria-hidden="true" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label="Open"
            render={
              <Button
                aria-label={`Open ${item.file.name}`}
                render={<a href={openUrl(item.file.id)} rel="noopener" target="_blank" />}
                size="icon"
                variant="media-close"
              />
            }
          >
            <ExternalLinkIcon aria-hidden="true" />
          </SharedTooltipTrigger>
          {item.file.hasAlpha ? (
            <SharedTooltipTrigger
              label={BACKDROP_LABEL[backdropAfter]}
              render={
                <Button
                  aria-label={BACKDROP_LABEL[backdropAfter]}
                  onClick={() => setBackdrop(backdropAfter)}
                  size="icon"
                  type="button"
                  variant="media-close"
                />
              }
            >
              <BackdropIcon aria-hidden="true" />
            </SharedTooltipTrigger>
          ) : null}
          <Button
            aria-label="Close image viewer"
            onClick={close}
            ref={closeButton}
            size="icon"
            type="button"
            variant="media-close"
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
        {count > 1 ? (
          <Button
            aria-label="Previous image"
            className="start-0 top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
            onClick={() => act("prev")}
            size="icon"
            type="button"
            variant="media-navigation"
          >
            <ChevronLeftIcon className="size-5" />
          </Button>
        ) : null}
        <div
          className="relative z-10 flex max-h-full max-w-[var(--media-width)] touch-none items-center justify-center"
          onPointerCancel={() => {
            drag.current = null;
          }}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
        >
          <TransformWrapper
            doubleClick={{ step: 1 }}
            key={item.file.id}
            maxScale={8}
            minScale={1}
            onInit={() => {
              scale.current = 1;
            }}
            onTransform={(_ref, state) => {
              scale.current = state.scale;
            }}
            panning={{ velocityDisabled: true }}
            ref={zoom}
            wheel={{ step: 0.2 }}
          >
            <TransformComponent
              contentClass="flex! items-center justify-center"
              wrapperClass="max-h-[var(--media-height)]! max-w-[var(--media-width)]!"
            >
              {/* A refetch that makes the preview ready starts the picture again from it. */}
              <ViewerImage
                backdrop={backdrop}
                file={item.file}
                key={`${item.file.id}:${item.file.preview}`}
              />
            </TransformComponent>
          </TransformWrapper>
        </div>
        {count > 1 ? (
          <Button
            aria-label="Next image"
            className="end-0 top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
            onClick={() => act("next")}
            size="icon"
            type="button"
            variant="media-navigation"
          >
            <ChevronRightIcon className="size-5" />
          </Button>
        ) : null}
        <p aria-atomic="true" aria-live="polite" className="sr-only">
          {viewerAnnouncement(index, count, item.file.name)}
        </p>
      </DialogPopup>
    </Dialog>
  );
}

/** The viewer's action for a key; Enter and Space stay with the focused button or link. */
function keyAction(event: KeyboardEvent<HTMLDivElement>): ViewerAction | null {
  const target = event.target;
  if (
    (event.key === "Enter" || event.key === " ") &&
    target instanceof HTMLElement &&
    target.closest("button, a")
  ) {
    return null;
  }
  return viewerKeyAction(event);
}
