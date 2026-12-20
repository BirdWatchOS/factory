// Previews (docs/plans/board/12-completeness.md#previews): a WebP preview and a ThumbHash
// placeholder made with sharp from a ready image of up to 50 megapixels and 30 MB. Attachments get
// a preview that fits in 1,600 × 1,600 pixels; profile photos a 256 × 256 square, cropped where the
// person chose or around the most interesting part. Animated images keep their first frame.
// src/files.ts runs it after the upload finish, and the minute job retries failures.
//
// sharp, a native module, loads on the first preview, not when the server starts: a server whose
// sharp cannot load still serves the board, and only previews fail.
import type { Metadata } from "sharp";
import { rgbaToThumbHash } from "thumbhash";

import type { FilePurpose } from "../db/rows";
import { FILE_LIMITS } from "./fileRules";

/** A square to cut from a photo, in the pixels of the image after its EXIF rotation. */
export interface Crop {
  x: number;
  y: number;
  size: number;
}

export interface Preview {
  /** The WebP preview. */
  bytes: Uint8Array;
  /** The ThumbHash placeholder, base64. */
  placeholder: string;
  animated: boolean;
  hasAlpha: boolean;
  /** The image's size after its EXIF rotation. */
  width: number;
  height: number;
}

/** A photo's crop that does not lie inside the image, or is under 64 pixels (or the short side). */
export class CropOutsideImage extends Error {
  constructor() {
    super("The crop lies outside the image, or is too small.");
    this.name = "CropOutsideImage";
  }
}

/** A failure that trying again cannot fix: too many pixels, or a format sharp cannot read. */
export function isFinalPreviewError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /pixel limit|unsupported image format/i.test(message);
}

/** The image's size as people see it: EXIF orientations 5 to 8 turn it a quarter. */
function shownSize(meta: Metadata): { width: number; height: number } {
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  return (meta.orientation ?? 1) >= 5 ? { width: height, height: width } : { width, height };
}

/** The smallest crop of a photo, in its pixels; a photo whose short side is smaller is cropped to it. */
const MIN_CROP = 64;

export async function renderPreview(
  input: Uint8Array,
  options: { purpose: FilePurpose; crop?: Crop | undefined },
): Promise<Preview> {
  const { default: sharp } = await import("sharp");
  const open = () => sharp(input, { limitInputPixels: FILE_LIMITS.previewPixels });
  const meta = await open().metadata();
  const { width, height } = shownSize(meta);
  let image = open().rotate();
  if (options.purpose === "avatar") {
    const crop = options.crop;
    if (crop) {
      if (
        crop.x < 0 ||
        crop.y < 0 ||
        crop.size < Math.min(MIN_CROP, width, height) ||
        crop.x + crop.size > width ||
        crop.y + crop.size > height
      ) {
        throw new CropOutsideImage();
      }
      image = image
        .extract({ left: crop.x, top: crop.y, width: crop.size, height: crop.size })
        .resize(256, 256);
    } else {
      image = image.resize(256, 256, { fit: "cover", position: sharp.strategy.attention });
    }
    image = image.webp({ quality: 85 });
  } else {
    image = image
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 });
  }
  const bytes = new Uint8Array(await image.toBuffer());
  // The placeholder comes from the preview itself, so it shows what the preview shows.
  const { data, info } = await sharp(bytes)
    .resize(100, 100, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const hash = rgbaToThumbHash(info.width, info.height, data);
  return {
    bytes,
    placeholder: Buffer.from(hash).toString("base64"),
    animated: (meta.pages ?? 1) > 1,
    hasAlpha: meta.hasAlpha ?? false,
    width,
    height,
  };
}
