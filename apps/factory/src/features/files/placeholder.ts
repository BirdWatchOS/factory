// The blurred stand-in an image box shows until its preview loads: the stored ThumbHash
// (files.placeholder, base64) decoded in the browser with thumbhash's own decoder. A decoded
// placeholder is a small PNG data URL, kept by its hash so a timeline decodes each one once.
import { thumbHashToDataURL } from "thumbhash";

const decoded = new Map<string, string | null>();
/** Enough for a long timeline; the oldest goes first. */
const KEEP = 500;

function bytesOf(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The placeholder as a data URL, or null when there is none or it does not decode. */
export function placeholderUrl(hash: string | null | undefined): string | null {
  if (!hash) return null;
  const known = decoded.get(hash);
  if (known !== undefined) return known;
  let url: string | null;
  try {
    url = thumbHashToDataURL(bytesOf(hash));
  } catch {
    url = null;
  }
  if (decoded.size >= KEEP) {
    const oldest = decoded.keys().next().value;
    if (oldest !== undefined) decoded.delete(oldest);
  }
  decoded.set(hash, url);
  return url;
}

/**
 * Whether a box draws its placeholder behind the picture: until a picture shows, and after that
 * only for an opaque image, where the picture covers it. A transparent image would show the blur
 * through its clear parts.
 */
export function keepsPlaceholder(hasAlpha: boolean, shown: boolean): boolean {
  return !(hasAlpha && shown);
}
