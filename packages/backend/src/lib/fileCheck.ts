// The upload finish's check of a file's first 64 KB (docs/plans/board/12-completeness.md#the-upload-flow):
// its real type from its bytes (file-type), how many lines a text file starts with, and an image's
// width and height (image-size). A file that claims to be an image, video, audio or PDF and is not
// becomes application/octet-stream, so it never shows inline; text must be UTF-8 with no NUL.
import { fileTypeFromBuffer } from "file-type";
import { imageSize } from "image-size";

import { INLINE_TYPES, isTextName, isTextType, normalizeType } from "./fileRules";

/** How many bytes the check reads: the first 64 KB. */
export const CHECK_BYTES = 65_536;
/** The most lines a text card reserves room for. */
export const TEXT_LINES_MAX = 12;

const OCTET = "application/octet-stream";

/** Types that would show inline if the bytes agreed: images (not SVG), video, audio and PDF. */
function claimsMedia(type: string): boolean {
  if (type === "image/svg+xml") return false;
  return (
    type.startsWith("image/") ||
    type.startsWith("video/") ||
    type.startsWith("audio/") ||
    type === "application/pdf"
  );
}

const family = (type: string) => type.split("/", 1)[0];

/**
 * Valid UTF-8 with no NUL. `whole` says the bytes are the whole file; otherwise a character cut
 * at the end of the 64 KB is not an error.
 */
export function isUtf8Text(bytes: Uint8Array, whole: boolean): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: !whole });
    return true;
  } catch {
    return false;
  }
}

/**
 * The checked type, from the declared type, the name and what file-type found (its MIME type, or
 * null). `isText` says whether the bytes are UTF-8 text with no NUL.
 */
export function decideType(i: {
  declared: string;
  name: string;
  detected: string | null;
  isText: boolean;
}): string {
  const declared = normalizeType(i.declared);
  let type: string;
  if (i.detected !== null) {
    const detected = normalizeType(i.detected);
    if (declared === OCTET || family(declared) === family(detected)) type = detected;
    else if (claimsMedia(declared)) type = OCTET;
    // XML found in a file sent as text/plain is still text.
    else if (isTextType(declared)) type = isTextType(detected) ? detected : OCTET;
    else type = INLINE_TYPES.has(declared) ? OCTET : declared;
  } else if (claimsMedia(declared)) {
    // Browsers often call TypeScript (.ts) MPEG video: a text name with text bytes stays text.
    type = isTextName(i.name) && i.isText ? "text/plain" : OCTET;
  } else if (isTextType(declared) || isTextName(i.name)) {
    type = isTextType(declared) ? declared : "text/plain";
  } else {
    type = INLINE_TYPES.has(declared) ? OCTET : declared;
  }
  // Every text answer, from any rule, must be UTF-8 with no NUL.
  if (isTextType(type) && !i.isText) return OCTET;
  return type;
}

/**
 * Lines a text file starts with, at most 12. When the bytes are only the start of the file, the
 * last, partial line is not counted.
 */
export function textLines(bytes: Uint8Array, whole: boolean): number {
  let newlines = 0;
  let last = -1;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0a) {
      newlines += 1;
      last = i;
      if (newlines >= TEXT_LINES_MAX) break;
    }
  }
  const lines = whole && last < bytes.length - 1 && bytes.length > 0 ? newlines + 1 : newlines;
  return Math.max(1, Math.min(TEXT_LINES_MAX, lines));
}

export interface Checked {
  type: string;
  width: number | null;
  height: number | null;
  textLines: number | null;
}

/**
 * Checks the first bytes of an upload of `size` bytes: its type, and an image's size (width and
 * height swapped for EXIF orientations 5 to 8, which turn it a quarter) or a text file's lines.
 * An image whose size marker lies past the first 64 KB keeps null sizes; the preview fills them.
 */
export async function checkFile(i: {
  bytes: Uint8Array;
  size: number;
  declared: string;
  name: string;
}): Promise<Checked> {
  const whole = i.bytes.length >= i.size;
  const detected = (await fileTypeFromBuffer(i.bytes).catch(() => undefined))?.mime ?? null;
  const type = decideType({
    declared: i.declared,
    name: i.name,
    detected,
    isText: isUtf8Text(i.bytes, whole),
  });
  let width: number | null = null;
  let height: number | null = null;
  if (type.startsWith("image/") && type !== "image/svg+xml") {
    try {
      const size = imageSize(i.bytes);
      if (size.width && size.height) {
        const turned = size.orientation !== undefined && size.orientation >= 5;
        width = turned ? size.height : size.width;
        height = turned ? size.width : size.height;
      }
    } catch {
      // Left null: the preview step reads the size from the whole image.
    }
  }
  return {
    type,
    width,
    height,
    textLines: isTextType(type) ? textLines(i.bytes, whole) : null,
  };
}
