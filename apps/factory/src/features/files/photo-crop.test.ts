import { describe, expect, it } from "vitest";

import {
  centred,
  coverSize,
  CROP_VIEW,
  cropOf,
  isAnimated,
  keyZoom,
  maxZoom,
  mayAnimate,
  PHOTO_PROBLEM,
  photoProblem,
  zoomAround,
} from "./photo-crop";

describe("photoProblem", () => {
  it("takes a PNG, JPEG, WebP or GIF up to 10 MB", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif", "IMAGE/PNG"]) {
      expect(photoProblem({ type, size: 1000 })).toBeNull();
    }
    expect(photoProblem({ type: "image/png", size: 10_485_760 })).toBeNull();
  });

  it("refuses other types, an empty type, empty files and files over 10 MB", () => {
    for (const type of ["image/svg+xml", "image/heic", "image/avif", "application/pdf", ""]) {
      expect(photoProblem({ type, size: 1000 })).toBe(PHOTO_PROBLEM);
    }
    expect(photoProblem({ type: "image/png", size: 10_485_761 })).toBe(PHOTO_PROBLEM);
    expect(photoProblem({ type: "image/png", size: 0 })).toBe(PHOTO_PROBLEM);
  });
});

describe("the crop", () => {
  const wide = { width: 2560, height: 1440 };

  it("covers the view with the photo's short side at zoom 1", () => {
    const cover = coverSize(wide);
    expect(cover.width).toBeCloseTo((2560 * CROP_VIEW) / 1440);
    expect(cover.height).toBe(CROP_VIEW);
    const tall = coverSize({ width: 600, height: 2000 });
    expect(tall.width).toBe(CROP_VIEW);
    expect(tall.height).toBeCloseTo((2000 * CROP_VIEW) / 600);
  });

  it("opens at a centre crop of the whole short side", () => {
    expect(cropOf(wide, centred(wide))).toEqual({ x: 560, y: 0, size: 1440 });
    const tall = { width: 600, height: 2000 };
    expect(cropOf(tall, centred(tall))).toEqual({ x: 0, y: 700, size: 600 });
  });

  it("follows a move to the right edge", () => {
    const cover = coverSize(wide);
    const atRight = { scale: 1, positionX: CROP_VIEW - cover.width, positionY: 0 };
    expect(cropOf(wide, atRight)).toEqual({ x: 1120, y: 0, size: 1440 });
  });

  it("zooms around the middle and keeps the photo covering the view", () => {
    const zoomed = zoomAround(wide, centred(wide), 2);
    expect(zoomed.scale).toBe(2);
    expect(cropOf(wide, zoomed)).toEqual({ x: 920, y: 360, size: 720 });
    // Back to zoom 1 from a corner stays inside the photo.
    const corner = { scale: 4, positionX: 0, positionY: 0 };
    const out = zoomAround(wide, corner, 1);
    expect(out.positionX).toBeLessThanOrEqual(0);
    expect(out.positionY).toBe(0);
    expect(cropOf(wide, out)).toEqual({ x: 0, y: 0, size: 1440 });
  });

  it("never zooms past a 64-pixel square, and keeps the square inside the photo", () => {
    expect(maxZoom(wide)).toBe(8);
    expect(maxZoom({ width: 200, height: 128 })).toBe(2);
    expect(maxZoom({ width: 40, height: 40 })).toBe(1);
    expect(
      zoomAround({ width: 200, height: 128 }, { scale: 1, positionX: 0, positionY: 0 }, 9).scale,
    ).toBe(2);
    const outside = { scale: 1, positionX: 500, positionY: -9999 };
    expect(cropOf(wide, outside)).toEqual({ x: 0, y: 0, size: 1440 });
  });

  it("crops the whole short side of a photo under 64 pixels, where the view shows it", () => {
    const tiny = { width: 48, height: 64 };
    expect(cropOf(tiny, centred(tiny))).toEqual({ x: 0, y: 8, size: 48 });
    const atBottom = { scale: 1, positionX: 0, positionY: CROP_VIEW - coverSize(tiny).height };
    expect(cropOf(tiny, atBottom)).toEqual({ x: 0, y: 16, size: 48 });
  });
});

describe("mayAnimate", () => {
  it("is true for the types that may be animated", () => {
    for (const type of ["image/gif", "image/png", "image/webp", "IMAGE/WEBP"]) {
      expect(mayAnimate(type)).toBe(true);
    }
    expect(mayAnimate("image/jpeg")).toBe(false);
  });
});

/** Bytes from numbers and lists of numbers, in order. */
const bytes = (...parts: (number | readonly number[])[]) => new Uint8Array(parts.flat());
const text = (value: string) => Array.from(value, (char) => char.charCodeAt(0));
const u32 = (value: number) => [
  value >>> 24,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];
const chunk = (name: string, data: readonly number[]) =>
  [u32(data.length), text(name), data, [0, 0, 0, 0]].flat();

/** A 1 × 1 PNG, with an acTL chunk of `frames` frames when given. */
function png(frames?: number): Uint8Array {
  return bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    chunk("IHDR", [u32(1), u32(1), [8, 6, 0, 0, 0]].flat()),
    frames === undefined ? [] : chunk("acTL", [u32(frames), u32(0)].flat()),
    chunk("IDAT", []),
    chunk("IEND", []),
  );
}

/** A 1 × 1 GIF of `frames` frames, each with a graphic control extension. */
function gif(frames: number): Uint8Array {
  const frame = [
    [0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00],
    [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00],
    [0x02, 0x02, 0x4c, 0x01, 0x00],
  ].flat();
  return bytes(
    text("GIF89a"),
    [1, 0, 1, 0, 0x80, 0, 0],
    [0, 0, 0, 255, 255, 255],
    Array.from({ length: frames }, () => frame).flat(),
    0x3b,
  );
}

/** The start of a WebP with a VP8X chunk of these flags. */
function webp(flags: number): Uint8Array {
  return bytes(
    text("RIFF"),
    [30, 0, 0, 0],
    text("WEBPVP8X"),
    [10, 0, 0, 0, flags],
    Array(9).fill(0),
  );
}

describe("isAnimated", () => {
  it("is true only for a photo with more than one frame", () => {
    expect(isAnimated("image/png", png())).toBe(false);
    expect(isAnimated("image/png", png(1))).toBe(false);
    expect(isAnimated("image/png", png(3))).toBe(true);
    expect(isAnimated("image/gif", gif(1))).toBe(false);
    expect(isAnimated("image/gif", gif(2))).toBe(true);
    expect(isAnimated("image/webp", webp(0x10))).toBe(false);
    expect(isAnimated("image/webp", webp(0x12))).toBe(true);
    expect(isAnimated("image/jpeg", gif(2))).toBe(false);
  });

  it("is false for bytes cut short", () => {
    expect(isAnimated("image/png", png(3).subarray(0, 20))).toBe(false);
    expect(isAnimated("image/gif", gif(2).subarray(0, 30))).toBe(false);
    expect(isAnimated("image/webp", webp(0x12).subarray(0, 16))).toBe(false);
  });
});

describe("keyZoom", () => {
  it("zooms by 0.25 per arrow key, between 1 and the most", () => {
    expect(keyZoom("ArrowRight", 1, 4)).toBe(1.25);
    expect(keyZoom("ArrowUp", 3.9, 4)).toBe(4);
    expect(keyZoom("ArrowLeft", 1.1, 4)).toBe(1);
    expect(keyZoom("ArrowDown", 2, 4)).toBe(1.75);
    expect(keyZoom("Home", 2, 4)).toBeNull();
    expect(keyZoom("PageUp", 2, 4)).toBeNull();
  });
});
