// Where a message's images go, as pure maths so the box is known before any pixel loads (no
// layout shift) and the tests can check every shape.
//
// - One image: its real shape, at most 480 px wide and 360 px tall, never wider than its own
//   pixels, never smaller than 48 px; 4:3 while its size is unknown.
// - 2–10 images: justified rows inside a 480 px box. Every image keeps its real shape at its row's
//   height (none is cropped, none is hidden). 2–3 images make one row 120–240 px tall; 4 make two
//   rows of two; 5–10 make rows of 3 (the last row 1–3), 120–160 px tall. A row whose images are
//   too tall for the width stops at the top of its range and is narrower than the box. A row too
//   wide to reach the bottom of its range splits in two (a panorama ends up alone in its row).
//
// The components scale every box down with the column (max-width: 100%), keeping each shape.

/** The widest box images take. */
export const MAX_WIDTH = 480;
/** The tallest a single image shows. */
export const MAX_SINGLE_HEIGHT = 360;
/** The smallest box an image shows in, so a 16 px icon stays clickable. */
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

/** The box of a message's only image. */
export function singleImageBox(image: ImageSize): Box {
  const ratio = aspectOf(image);
  const known = image.width !== null && image.width > 0 && image.height !== null;
  // Never past the image's own pixels, the box, or the width that makes it 360 px tall.
  let width = Math.min(known ? image.width! : MAX_WIDTH, MAX_WIDTH, MAX_SINGLE_HEIGHT * ratio);
  let height = width / ratio;
  if (width < MIN_BOX || height < MIN_BOX) {
    // A tiny image sits in a 48 px box at its shape: the short side is 48 px.
    const scale = MIN_BOX / Math.min(width, height);
    width = Math.min(width * scale, MAX_WIDTH);
    height = width / ratio;
  }
  return { width: round(width), height: round(height) };
}

export interface Tile extends Box {
  /** The image's place in the message's list of images. */
  index: number;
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
  const sum = images.reduce((total, image) => total + image.aspect, 0);
  const fill = (width - gaps) / sum;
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
    width: round(image.aspect * height),
    height: round(height),
  }));
  return [{ width: round(sum * height + gaps), height: round(height), tiles }];
}

/** The rows of 2–10 images, in their order, inside a box `width` px wide (480 by default). */
export function justifiedRows(images: readonly ImageSize[], width = MAX_WIDTH): Row[] {
  const items = images.map((image, index) => ({ index, aspect: aspectOf(image) }));
  const clamp = items.length <= 3 ? FEW : MANY;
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
