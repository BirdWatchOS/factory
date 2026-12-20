import { describe, expect, it } from "vitest";

import {
  centred,
  coverSize,
  CROP_VIEW,
  cropOf,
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
