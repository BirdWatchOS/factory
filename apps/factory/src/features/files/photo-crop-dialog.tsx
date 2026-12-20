// The crop step of a profile photo (Settings → Account → Photo): the picked photo in a round mask,
// opening at a centre crop. Drag (or the arrow keys) moves it, the slider, the wheel or a pinch
// zooms it (react-zoom-pan-pinch). Save hands back the square the mask shows, in the photo's own
// pixels (features/files/photo-crop.ts), and people.setPhoto cuts it out on the server. An
// animated image becomes a still photo; when the picked GIF, PNG or WebP really has more than one
// frame (isAnimated reads its bytes), the dialog says so. The arrow keys on the Zoom slider zoom
// by 0.25, as they do on the photo.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useEffect, useRef, useState } from "react";
import {
  type ReactZoomPanPinchRef,
  TransformComponent,
  TransformWrapper,
} from "react-zoom-pan-pinch";

import {
  centred,
  coverSize,
  type Crop,
  CROP_VIEW,
  cropOf,
  isAnimated,
  keyZoom,
  maxZoom,
  mayAnimate,
  type View,
  zoomAround,
} from "./photo-crop";

/** A picked photo: its type and a blob: address of it. */
export interface PickedPhoto {
  type: string;
  url: string;
}

/** The crop step. `photo` null keeps it closed; closing it without Save calls onCancel. */
export function PhotoCropDialog({
  photo,
  onCancel,
  onSave,
}: {
  photo: PickedPhoto | null;
  onCancel: () => void;
  onSave: (crop: Crop | null) => void;
}) {
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      open={photo !== null}
    >
      {photo ? <CropForm key={photo.url} onSave={onSave} photo={photo} /> : null}
    </Dialog>
  );
}

interface Loaded {
  /** The photo's size after its EXIF rotation, as the browser shows it. */
  size: { width: number; height: number };
  /** Where it starts: zoom 1, centred. */
  start: View;
}

function CropForm({ photo, onSave }: { photo: PickedPhoto; onSave: (crop: Crop | null) => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [at, setAt] = useState<View | null>(null);
  const zoom = useRef<ReactZoomPanPinchRef>(null);
  const cover = loaded ? coverSize(loaded.size) : null;
  const most = loaded ? maxZoom(loaded.size) : 1;
  const animated = useAnimated(photo);
  const zoomTo = (scale: number) => {
    if (!loaded || !at) return;
    const next = zoomAround(loaded.size, at, scale);
    zoom.current?.setTransform(next.positionX, next.positionY, next.scale, 0);
    setAt(next);
  };

  return (
    <DialogPopup className="max-w-sm" closeButtonSize="icon-sm">
      <DialogHeader>
        <DialogTitle>Crop your photo</DialogTitle>
        <DialogDescription>
          Drag the photo to move it, and zoom with the slider. People see what is inside the circle.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col items-center gap-4">
          <div
            className="relative shrink-0 overflow-hidden rounded-lg bg-muted"
            style={{ width: CROP_VIEW, height: CROP_VIEW }}
          >
            {loaded && cover ? (
              <TransformWrapper
                doubleClick={{ disabled: true }}
                disablePadding
                initialPositionX={loaded.start.positionX}
                initialPositionY={loaded.start.positionY}
                initialScale={1}
                keyboard={{ disabled: false, panStep: 16, zoomStep: 0.25 }}
                limitToBounds
                maxScale={most}
                minScale={1}
                onTransform={(_ref, state) => setAt(state)}
                panning={{ velocityDisabled: true }}
                ref={zoom}
                wheel={{ step: 0.1 }}
              >
                <TransformComponent
                  contentStyle={{ width: cover.width, height: cover.height }}
                  wrapperClass="cursor-grab touch-none rounded-lg focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 active:cursor-grabbing"
                  wrapperProps={{
                    "aria-label": "Photo. Drag it, or use the arrow keys, to move it.",
                    role: "group",
                  }}
                  wrapperStyle={{ width: CROP_VIEW, height: CROP_VIEW }}
                >
                  <img
                    alt=""
                    className="size-full max-w-none select-none"
                    draggable={false}
                    src={photo.url}
                  />
                </TransformComponent>
              </TransformWrapper>
            ) : unreadable ? (
              <p className="grid size-full place-items-center p-6 text-center text-muted-foreground text-sm">
                This photo can't be read. Choose another one.
              </p>
            ) : (
              <div className="grid size-full place-items-center">
                <Spinner />
                {/* Loads the photo to learn its size; the crop view shows it once it has one. */}
                <img
                  alt=""
                  className="hidden"
                  onError={() => setUnreadable(true)}
                  onLoad={(event) => {
                    const size = {
                      width: event.currentTarget.naturalWidth,
                      height: event.currentTarget.naturalHeight,
                    };
                    if (size.width < 1 || size.height < 1) {
                      setUnreadable(true);
                      return;
                    }
                    const start = centred(size);
                    setLoaded({ size, start });
                    setAt(start);
                  }}
                  src={photo.url}
                />
              </div>
            )}
            {/* The round mask: everything outside the circle is dimmed. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgb(0_0_0/0.55)] ring-2 ring-white/80"
            />
          </div>
          <label className="flex w-full max-w-64 items-center gap-3 text-muted-foreground text-xs">
            Zoom
            <input
              className="min-w-0 flex-1 accent-primary"
              disabled={!loaded || most <= 1}
              max={most}
              min={1}
              onChange={(event) => zoomTo(Number(event.currentTarget.value))}
              onKeyDown={(event) => {
                const next = keyZoom(event.key, at?.scale ?? 1, most);
                if (next === null) return;
                event.preventDefault();
                zoomTo(next);
              }}
              step={0.01}
              type="range"
              value={at?.scale ?? 1}
            />
          </label>
          {animated ? (
            <p className="text-muted-foreground text-xs">
              An animated image becomes a still photo.
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button size="default" variant="outline" />}>Cancel</DialogClose>
        <Button
          disabled={!loaded}
          onClick={() => onSave(loaded && at ? cropOf(loaded.size, at) : null)}
          size="default"
        >
          Save photo
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}

/** Whether the picked photo has more than one frame: false until its bytes are read. */
function useAnimated(photo: PickedPhoto): boolean {
  const [animated, setAnimated] = useState(false);
  // Reads the picked file's bytes, an outside source, once per photo.
  useEffect(() => {
    if (!mayAnimate(photo.type)) return;
    let live = true;
    void fetch(photo.url)
      .then((response) => response.arrayBuffer())
      .then((buffer) => {
        if (live) setAnimated(isAnimated(photo.type, new Uint8Array(buffer)));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [photo.type, photo.url]);
  return animated;
}
