import { describe, expect, it } from "vitest";

import {
  aspectOf,
  GAP,
  justifiedRows,
  MAX_SINGLE_HEIGHT,
  MAX_WIDTH,
  MIN_BOX,
  rowsBox,
  singleImageBox,
} from "./layout";

const close = (a: number, b: number, digits = 1) => expect(a).toBeCloseTo(b, digits);

describe("singleImageBox", () => {
  it("keeps a wide screenshot at its shape inside 480 px", () => {
    const box = singleImageBox({ width: 2560, height: 1440 });
    expect(box.width).toBe(MAX_WIDTH);
    close(box.height, 270);
  });

  it("stops a tall image at 360 px high", () => {
    const box = singleImageBox({ width: 600, height: 2000 });
    close(box.height, MAX_SINGLE_HEIGHT);
    close(box.width, 108);
  });

  it("never grows an image past its own pixels", () => {
    expect(singleImageBox({ width: 64, height: 48 })).toEqual({ width: 64, height: 48 });
  });

  it("puts a tiny image in a 48 px box at its shape", () => {
    expect(singleImageBox({ width: 16, height: 16 })).toEqual({ width: MIN_BOX, height: MIN_BOX });
    const box = singleImageBox({ width: 20, height: 10 });
    expect(box.height).toBe(MIN_BOX);
    expect(box.width).toBe(96);
  });

  it("uses 4:3 while the size is unknown", () => {
    const box = singleImageBox({ width: null, height: null });
    expect(box.width).toBe(MAX_WIDTH);
    close(box.height, 360);
    expect(aspectOf({ width: 0, height: 10 })).toBeCloseTo(4 / 3);
  });
});

const shapes = {
  wide: { width: 2560, height: 1440 },
  tall: { width: 600, height: 2000 },
  square: { width: 800, height: 800 },
  photo: { width: 4032, height: 3024 },
  portrait: { width: 1080, height: 1920 },
  panorama: { width: 8000, height: 800 },
  unknown: { width: null, height: null },
};
const mixed = [
  shapes.wide,
  shapes.tall,
  shapes.square,
  shapes.photo,
  shapes.portrait,
  shapes.wide,
  shapes.unknown,
  shapes.square,
  shapes.tall,
  shapes.photo,
];

describe("justifiedRows", () => {
  for (let count = 2; count <= 10; count += 1) {
    it(`places all ${count} images, uncropped, inside the box`, () => {
      const images = mixed.slice(0, count);
      const rows = justifiedRows(images);
      const placed = rows.flatMap((row) => row.tiles.map((tile) => tile.index));
      expect(placed).toEqual(images.map((_, index) => index));
      const clamp = count <= 3 ? { min: 120, max: 240 } : { min: 120, max: 160 };
      for (const row of rows) {
        expect(row.width).toBeLessThanOrEqual(MAX_WIDTH + 0.01);
        expect(row.height).toBeGreaterThanOrEqual(clamp.min - 0.01);
        expect(row.height).toBeLessThanOrEqual(clamp.max + 0.01);
        for (const tile of row.tiles) {
          // Every tile keeps the image's own shape: nothing is cropped.
          close(tile.width / tile.height, aspectOf(images[tile.index]!), 1);
          close(tile.height, row.height, 1);
        }
        const used = row.tiles.reduce((sum, tile) => sum + tile.width, 0);
        close(used + GAP * (row.tiles.length - 1), row.width, 0);
      }
    });
  }

  it("makes one row for 2 or 3 images, two rows of two for 4, rows of 3 beyond", () => {
    const squares = (n: number) => Array.from({ length: n }, () => shapes.square);
    expect(justifiedRows(squares(2)).map((row) => row.tiles.length)).toEqual([2]);
    expect(justifiedRows(squares(3)).map((row) => row.tiles.length)).toEqual([3]);
    expect(justifiedRows(squares(4)).map((row) => row.tiles.length)).toEqual([2, 2]);
    expect(justifiedRows(squares(5)).map((row) => row.tiles.length)).toEqual([3, 2]);
    expect(justifiedRows(squares(7)).map((row) => row.tiles.length)).toEqual([3, 3, 1]);
    expect(justifiedRows(squares(10)).map((row) => row.tiles.length)).toEqual([3, 3, 3, 1]);
  });

  it("fills the width when the shapes allow it", () => {
    const rows = justifiedRows([shapes.wide, shapes.wide, shapes.wide]);
    // Three 16:9 images at 480 px share a height under 120 px: the row splits instead.
    expect(rows.length).toBe(2);
    const two = justifiedRows([shapes.square, shapes.square]);
    close(two[0]!.width, MAX_WIDTH, 0);
    close(two[0]!.height, 238, 0);
  });

  it("narrows a row of tall images rather than going past the clamp", () => {
    const [row] = justifiedRows([shapes.tall, shapes.tall]);
    expect(row!.height).toBe(240);
    expect(row!.width).toBeLessThan(MAX_WIDTH);
  });

  it("gives a panorama a row of its own at its shape", () => {
    const rows = justifiedRows([shapes.panorama, shapes.square]);
    expect(rows.map((row) => row.tiles.length)).toEqual([1, 1]);
    expect(rows[0]!.width).toBeLessThanOrEqual(MAX_WIDTH);
    close(rows[0]!.tiles[0]!.width / rows[0]!.tiles[0]!.height, 10);
  });

  it("sums the rows into one box", () => {
    const rows = justifiedRows([shapes.square, shapes.square, shapes.square, shapes.square]);
    const box = rowsBox(rows);
    expect(box.width).toBeLessThanOrEqual(MAX_WIDTH);
    close(box.height, rows[0]!.height + rows[1]!.height + GAP);
  });
});
