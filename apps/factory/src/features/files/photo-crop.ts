// The profile photo's rules and crop maths (features/files/photo-crop-dialog.tsx): which photos the
// browser refuses before the upload, and the square of the photo the round mask shows, in the
// photo's own pixels (after its EXIF rotation, as the browser shows it and the server's sharp
// reads it), which people.setPhoto cuts out before it makes the 256 × 256 preview.
import { FILE_LIMITS, normalizeType, PHOTO_TYPES } from "@birdwatch/factory-backend/lib/fileRules";

/** What the Photo row says about a photo it refuses. */
export const PHOTO_PROBLEM = "Use a PNG, JPEG, WebP or GIF photo up to 10 MB.";

/** Why a picked file can't be a photo, or null when it can. */
export function photoProblem(file: { type: string; size: number }): string | null {
  if (!PHOTO_TYPES.has(normalizeType(file.type))) return PHOTO_PROBLEM;
  if (file.size <= 0 || file.size > FILE_LIMITS.photoBytes) return PHOTO_PROBLEM;
  return null;
}

/** The file input's accept list. */
export const PHOTO_ACCEPT = [...PHOTO_TYPES].join(",");

/** The crop view's side in CSS pixels: the round mask's diameter. */
export const CROP_VIEW = 256;
/** The smallest square the server takes, in the photo's pixels (or the short side, when smaller). */
export const MIN_CROP = 64;
/** The most the crop zooms in. */
export const MAX_ZOOM = 8;

/** A square of the photo, in its pixels: what people.setPhoto takes. */
export interface Crop {
  x: number;
  y: number;
  size: number;
}

/** Where the zoomed photo sits in the view: react-zoom-pan-pinch's state. */
export interface View {
  scale: number;
  positionX: number;
  positionY: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Types that may be animated: the server keeps only their first frame. */
const MAY_ANIMATE = new Set(["image/gif", "image/png", "image/webp"]);

/** Whether a photo of this type may be animated, so its bytes are worth reading (isAnimated). */
export function mayAnimate(type: string): boolean {
  return MAY_ANIMATE.has(normalizeType(type));
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/**
 * Whether the photo's bytes hold more than one frame: an animated GIF, an APNG (an acTL chunk
 * before the image data, with more than one frame) or an animated WebP (the VP8X animation flag).
 * The crop step says "An animated image becomes a still photo." only then.
 */
export function isAnimated(type: string, bytes: Uint8Array): boolean {
  const kind = normalizeType(type);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === "image/png") {
    let at = 8;
    while (at + 8 <= bytes.length) {
      const length = view.getUint32(at);
      const name = ascii(bytes, at + 4, 4);
      if (name === "IDAT" || name === "IEND") return false;
      if (name === "acTL") return at + 12 <= bytes.length && view.getUint32(at + 8) > 1;
      at += 12 + length;
    }
    return false;
  }
  if (kind === "image/webp") {
    // RIFF, size, WEBP, then the first chunk: VP8X carries the flags in its first byte.
    return bytes.length > 20 && ascii(bytes, 12, 4) === "VP8X" && (bytes[20]! & 0x02) !== 0;
  }
  if (kind === "image/gif") return gifFrames(bytes) > 1;
  return false;
}

/** How many frames a GIF has, counted up to 2. */
function gifFrames(bytes: Uint8Array): number {
  if (bytes.length < 13 || ascii(bytes, 0, 3) !== "GIF") return 0;
  const colours = (flags: number) => ((flags & 0x80) !== 0 ? 3 * 2 ** ((flags & 0x07) + 1) : 0);
  /** Skips data sub-blocks from `at`; returns where the next block starts. */
  const skipBlocks = (from: number) => {
    let at = from;
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1;
    return at + 1;
  };
  let at = 13 + colours(bytes[10]!);
  let frames = 0;
  while (at < bytes.length && frames < 2) {
    const block = bytes[at];
    if (block === 0x21) {
      at = skipBlocks(at + 2);
    } else if (block === 0x2c) {
      frames += 1;
      if (at + 10 > bytes.length) break;
      at = skipBlocks(at + 10 + colours(bytes[at + 9]!) + 1);
    } else {
      break;
    }
  }
  return frames;
}

/** How far one arrow key press on the Zoom slider zooms, as the arrow keys on the photo do. */
export const ZOOM_KEY_STEP = 0.25;

/**
 * The zoom after a key on the Zoom slider, or null for a key the slider handles itself. The
 * arrow keys move by ZOOM_KEY_STEP, kept between 1 and `most`.
 */
export function keyZoom(key: string, scale: number, most: number): number | null {
  const step =
    key === "ArrowRight" || key === "ArrowUp"
      ? ZOOM_KEY_STEP
      : key === "ArrowLeft" || key === "ArrowDown"
        ? -ZOOM_KEY_STEP
        : null;
  if (step === null) return null;
  return clamp(scale + step, 1, most);
}

/** The photo's size in the view at zoom 1: its short side fills the view. */
export function coverSize(
  photo: { width: number; height: number },
  view = CROP_VIEW,
): { width: number; height: number } {
  const scale = view / Math.min(photo.width, photo.height);
  return { width: photo.width * scale, height: photo.height * scale };
}

/** How far the slider zooms: up to 8×, but never to a square under 64 pixels of the photo. */
export function maxZoom(photo: { width: number; height: number }): number {
  return clamp(Math.min(photo.width, photo.height) / MIN_CROP, 1, MAX_ZOOM);
}

/** Zoom 1, centred: the dialog opens at a centre crop. */
export function centred(photo: { width: number; height: number }, view = CROP_VIEW): View {
  const size = coverSize(photo, view);
  return { scale: 1, positionX: (view - size.width) / 2, positionY: (view - size.height) / 2 };
}

/**
 * The square the view shows, in the photo's pixels, kept inside the photo and at least 64 pixels
 * (the whole short side of a photo under 64 pixels, which never zooms).
 */
export function cropOf(photo: { width: number; height: number }, at: View, view = CROP_VIEW): Crop {
  const side = Math.min(photo.width, photo.height);
  // CSS pixels of the view per pixel of the photo.
  const perPixel = (view / side) * at.scale;
  const size = clamp(Math.round(view / perPixel), Math.min(MIN_CROP, side), side);
  return {
    x: clamp(Math.round(-at.positionX / perPixel), 0, photo.width - size),
    y: clamp(Math.round(-at.positionY / perPixel), 0, photo.height - size),
    size,
  };
}

/**
 * The view after the slider sets a new zoom: the point in the middle of the view stays put, and
 * the photo still covers the whole view.
 */
export function zoomAround(
  photo: { width: number; height: number },
  at: View,
  scale: number,
  view = CROP_VIEW,
): View {
  const size = coverSize(photo, view);
  const next = clamp(scale, 1, maxZoom(photo));
  const middle = view / 2;
  const ratio = next / at.scale;
  return {
    scale: next,
    positionX: clamp(middle - (middle - at.positionX) * ratio, view - size.width * next, 0),
    positionY: clamp(middle - (middle - at.positionY) * ratio, view - size.height * next, 0),
  };
}
