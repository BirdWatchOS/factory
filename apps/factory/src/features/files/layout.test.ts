import { describe, expect, it } from "vitest";

import {
  aspectOf,
  GAP,
  imageInBox,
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
    expect(singleImageBox({ width: 64, height: 48 })).toEqual({
      width: 64,
      height: 48,
      image: { width: 64, height: 48 },
    });
  });

  it("puts a tiny image in the middle of a 48 px box at its own size", () => {
    expect(singleImageBox({ width: 16, height: 16 })).toEqual({
      width: MIN_BOX,
      height: MIN_BOX,
      image: { width: 16, height: 16 },
    });
    expect(singleImageBox({ width: 20, height: 10 })).toEqual({
      width: MIN_BOX,
      height: MIN_BOX,
      image: { width: 20, height: 10 },
    });
  });

  it("keeps a full-page screenshot within 360 px high and at least 48 px wide", () => {
    const box = singleImageBox({ width: 1440, height: 30000 });
    expect(box.width).toBe(MIN_BOX);
    expect(box.height).toBe(MAX_SINGLE_HEIGHT);
    close(box.image.height, MAX_SINGLE_HEIGHT);
    close(box.image.width, 17.28);
  });

  it("keeps a thin strip within 480 px wide and at least 48 px high", () => {
    const banner = singleImageBox({ width: 2000, height: 100 });
    expect(banner).toEqual({
      width: MAX_WIDTH,
      height: MIN_BOX,
      image: { width: 480, height: 24 },
    });
    const sliver = singleImageBox({ width: 1000, height: 10 });
    expect(sliver.width).toBe(MAX_WIDTH);
    expect(sliver.height).toBe(MIN_BOX);
    close(sliver.image.height, 4.8);
  });

  it("never makes a box past 480 x 360 px or under 48 px", () => {
    const sizes: [number, number][] = [
      [1440, 30000],
      [1080, 20000],
      [4, 400],
      [2000, 100],
      [1000, 10],
      [20, 10],
      [16, 16],
      [1, 1],
      [100000, 1],
      [1, 100000],
    ];
    for (const [width, height] of sizes) {
      const box = singleImageBox({ width, height });
      expect(box.width).toBeGreaterThanOrEqual(MIN_BOX);
      expect(box.height).toBeGreaterThanOrEqual(MIN_BOX);
      expect(box.width).toBeLessThanOrEqual(MAX_WIDTH);
      expect(box.height).toBeLessThanOrEqual(MAX_SINGLE_HEIGHT);
      expect(box.image.width).toBeLessThanOrEqual(Math.min(width, box.width));
      expect(box.image.height).toBeLessThanOrEqual(Math.min(height, box.height) + 0.01);
    }
  });

  it("uses 4:3 while the size is unknown", () => {
    const box = singleImageBox({ width: null, height: null });
    expect(box.width).toBe(MAX_WIDTH);
    close(box.height, 360);
    expect(aspectOf({ width: 0, height: 10 })).toBeCloseTo(4 / 3);
  });
});

describe("imageInBox", () => {
  it("fills a box of the same shape", () => {
    expect(imageInBox({ width: 480, height: 270 }, 16 / 9)).toEqual({ width: 1, height: 1 });
  });

  it("centres a tall image in a wider box by its width", () => {
    const share = imageInBox({ width: 48, height: 360 }, 1440 / 30000);
    close(share.width, 17.28 / 48, 3);
    expect(share.height).toBe(1);
  });

  it("centres a wide image in a taller box by its height", () => {
    const share = imageInBox({ width: 480, height: 48 }, 20);
    expect(share.width).toBe(1);
    close(share.height, 0.5, 3);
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
      const clamp = count <= 4 ? { min: 120, max: 240 } : { min: 120, max: 160 };
      for (const row of rows) {
        expect(row.width).toBeLessThanOrEqual(MAX_WIDTH + 0.01);
        expect(row.height).toBeGreaterThanOrEqual(clamp.min - 0.01);
        expect(row.height).toBeLessThanOrEqual(clamp.max + 0.01);
        for (const tile of row.tiles) {
          // Every tile keeps the image's own shape (nothing is cropped), or is 48 px wide.
          expect(tile.aspect).toBeCloseTo(aspectOf(images[tile.index]!), 5);
          if (tile.width > MIN_BOX) close(tile.width / tile.height, tile.aspect, 1);
          expect(tile.width).toBeGreaterThanOrEqual(MIN_BOX);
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

  it("justifies 4 images like 2 or 3: rows up to 240 px that fill the width", () => {
    const rows = justifiedRows([shapes.photo, shapes.photo, shapes.photo, shapes.photo]);
    expect(rows.map((row) => row.tiles.length)).toEqual([2, 2]);
    for (const row of rows) close(row.width, MAX_WIDTH, 0);
    const phones = justifiedRows(Array.from({ length: 4 }, () => ({ width: 1170, height: 2532 })));
    for (const row of phones) expect(row.height).toBe(240);
  });

  it("gives a very tall image a 48 px tile, without going past the box", () => {
    const strip = { width: 1440, height: 30000 };
    const rows = justifiedRows([strip, shapes.square, strip]);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row!.tiles[0]!.width).toBe(MIN_BOX);
    expect(row!.tiles[2]!.width).toBe(MIN_BOX);
    expect(row!.width).toBeLessThanOrEqual(MAX_WIDTH);
    const tall = justifiedRows(Array.from({ length: 10 }, () => strip));
    for (const each of tall) {
      expect(each.width).toBeLessThanOrEqual(MAX_WIDTH);
      for (const tile of each.tiles) expect(tile.width).toBe(MIN_BOX);
    }
  });

  it("sums the rows into one box", () => {
    const rows = justifiedRows([shapes.square, shapes.square, shapes.square, shapes.square]);
    const box = rowsBox(rows);
    expect(box.width).toBeLessThanOrEqual(MAX_WIDTH);
    close(box.height, rows[0]!.height + rows[1]!.height + GAP);
  });
});
