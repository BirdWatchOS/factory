// Where a message's images go, as pure maths so the box is known before any pixel loads (no
// layout shift) and the tests can check every shape.
//
// - One image: its real shape, at most 480 px wide and 360 px tall, never past its own pixels;
//   4:3 while its size is unknown. The box is at least 48 x 48 px (and still at most 480 x 360),
//   so a tiny icon or a thin strip stays clickable: the image then sits in the middle of the box
//   at its fitted size (letterboxed, never cropped and never scaled up).
// - 2–10 images: justified rows inside a 480 px box. Every image keeps its real shape at its row's
//   height (none is cropped, none is hidden). 2–3 images make one row 120–240 px tall; 4 make two
//   rows of two, each the same way; 5–10 make rows of 3 (the last row 1–3), 120–160 px tall. A row
//   whose images are too tall for the width stops at the top of its range and is narrower than
//   the box. A row too wide to reach the bottom of its range splits in two (a panorama ends up
//   alone in its row). A tile is at least 48 px wide; a very tall image sits in the middle of it.
//
// The components scale every box down with the column (max-width: 100%), keeping each shape.

/** The widest box images take. */
export const MAX_WIDTH = 480;
/** The tallest a single image shows. */
export const MAX_SINGLE_HEIGHT = 360;
/** The smallest side of an image's box, so a 16 px icon or a thin strip stays clickable. */
export const MIN_BOX = 48;
/** The gap between tiles: Tailwind's gap-1. */
export const GAP = 4;

/** A shape that is not known yet, until the preview fills in the real size. */
const UNKNOWN_RATIO = 4 / 3;

export interface ImageSize {
  width: number | null;
  height: number | null;
}

export interface Box {
  width: number;
  height: number;
}

/** The image's width over its height; 4:3 when the size is unknown. */
export function aspectOf(image: ImageSize): number {
  const { width, height } = image;
  if (!width || !height || width <= 0 || height <= 0) return UNKNOWN_RATIO;
  return width / height;
}

/** A box, and the image's own size inside it when that is smaller (it sits in the middle). */
export interface FittedBox extends Box {
  image: Box;
}

/** The box of a message's only image. */
export function singleImageBox(image: ImageSize): FittedBox {
  const ratio = aspectOf(image);
  const known = image.width !== null && image.width > 0 && image.height !== null;
  // Never past the image's own pixels, the box, or the width that makes it 360 px tall.
  const width = Math.min(known ? image.width! : MAX_WIDTH, MAX_WIDTH, MAX_SINGLE_HEIGHT * ratio);
  const height = width / ratio;
  // At least 48 px each way; neither side grows past its limit, as the fitted size is within it.
  return {
    width: round(Math.max(width, MIN_BOX)),
    height: round(Math.max(height, MIN_BOX)),
    image: { width: round(width), height: round(height) },
  };
}

/**
 * Where an image of `aspect` sits inside a box: its width and height as shares of the box's
 * (1 when it fills that side), so the image keeps its shape at any scale of the box.
 */
export function imageInBox(box: Box, aspect: number): Box {
  const boxAspect = box.width / box.height;
  // Rounding to 0.01 px leaves a box a hair off the image's shape: that still fills it.
  if (!Number.isFinite(boxAspect) || boxAspect <= 0 || Math.abs(boxAspect / aspect - 1) < 0.005) {
    return { width: 1, height: 1 };
  }
  return boxAspect > aspect
    ? { width: aspect / boxAspect, height: 1 }
    : { width: 1, height: boxAspect / aspect };
}

export interface Tile extends Box {
  /** The image's place in the message's list of images. */
  index: number;
  /** The image's own shape; the tile is wider only when it is 48 px wide. */
  aspect: number;
}

export interface Row extends Box {
  tiles: Tile[];
}

interface Clamp {
  min: number;
  max: number;
}

const FEW: Clamp = { min: 120, max: 240 };
const MANY: Clamp = { min: 120, max: 160 };

/** The fewest images that use the lower row heights (5–10 images). */
const MANY_FROM = 5;

/** How many images go in each row, before rows too wide to fit are split. */
function rowSizes(count: number): number[] {
  if (count <= 3) return [count];
  if (count === 4) return [2, 2];
  const sizes: number[] = [];
  for (let left = count; left > 0; left -= 3) sizes.push(Math.min(3, left));
  return sizes;
}

/** One row at one shared height that fills the width, kept within the clamp. */
function fitRow(images: { index: number; aspect: number }[], width: number, clamp: Clamp): Row[] {
  const gaps = GAP * (images.length - 1);
  // Images too tall to be 48 px wide at the row's height take a 48 px tile; the rest share what
  // is left. Each pass can only add images to that set, so this ends within one pass per image.
  let narrow = new Set<number>();
  let fill = 0;
  for (;;) {
    const free = images.filter((image) => !narrow.has(image.index));
    const sum = free.reduce((total, image) => total + image.aspect, 0);
    fill = sum > 0 ? (width - gaps - MIN_BOX * narrow.size) / sum : Number.POSITIVE_INFINITY;
    const height = Math.min(fill, clamp.max);
    const next = new Set(
      images.filter((image) => image.aspect * height < MIN_BOX).map((image) => image.index),
    );
    if (next.size === narrow.size) break;
    narrow = next;
  }
  if (fill < clamp.min && images.length > 1) {
    // Too wide to reach the clamp: split the row and fit each half.
    const half = Math.ceil(images.length / 2);
    return [
      ...fitRow(images.slice(0, half), width, clamp),
      ...fitRow(images.slice(half), width, clamp),
    ];
  }
  // Tall images stop at the top of the clamp and leave the row narrower than the box. A lone
  // panorama too wide for even the bottom of the clamp fills the width at its own shape.
  const height = Math.min(fill, clamp.max);
  const tiles = images.map((image) => ({
    index: image.index,
    aspect: image.aspect,
    width: round(Math.max(image.aspect * height, MIN_BOX)),
    height: round(height),
  }));
  const used = tiles.reduce((total, tile) => total + tile.width, 0);
  return [{ width: round(used + gaps), height: round(height), tiles }];
}

/** The rows of 2–10 images, in their order, inside a box `width` px wide (480 by default). */
export function justifiedRows(images: readonly ImageSize[], width = MAX_WIDTH): Row[] {
  const items = images.map((image, index) => ({ index, aspect: aspectOf(image) }));
  const clamp = items.length < MANY_FROM ? FEW : MANY;
  const rows: Row[] = [];
  let start = 0;
  for (const size of rowSizes(items.length)) {
    rows.push(...fitRow(items.slice(start, start + size), width, clamp));
    start += size;
  }
  return rows;
}

/** The whole box of a set of rows: the widest row, and every row with the gaps between. */
export function rowsBox(rows: readonly Row[]): Box {
  return {
    width: Math.max(0, ...rows.map((row) => row.width)),
    height: round(rows.reduce((total, row) => total + row.height, 0) + GAP * (rows.length - 1)),
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
