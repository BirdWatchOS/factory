// What happens to files before they upload: the checks the server makes too (size, empty files, at
// most 10 on a message, no folders), refused at once with one message for all of them; the paste
// rule that decides whether a clipboard holds files or text; dated names for pasted screenshots;
// and HEIC photos turned into JPEG when this browser can read them. Pure, except the HEIC
// conversion and reading a video's size, which need the browser.
// After t3code@cba2f06 apps/web/src/components/chat/composerAttachmentFiles.ts (intake checks)
// and apps/web/src/components/chat/useComposerAttachmentIntake.ts (paste and drop intake).
import { FILE_LIMITS } from "@birdwatch/factory-backend/lib/fileRules";
import { splitTransferredFiles } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/workspaceFileDrop";

import { formatFileSize } from "./file-icons";

/** Files and folders handed over by a picker, a paste or a drop. */
export interface Picked {
  files: File[];
  folders: File[];
}

export interface Intake {
  /** The files that may upload, in order. */
  accepted: File[];
  /** Why the others may not, one line each, ready to show together. */
  refused: string[];
}

const FOLDERS = "Folders can't be uploaded. Zip the folder first.";

/**
 * A size in a refusal: "120 MB", with one decimal, rounded up, when it is within 5% of the
 * limit ("100.4 MB"), so a file just over the limit never reads as exactly the limit.
 */
export function refusalSize(bytes: number, limit: number = FILE_LIMITS.fileBytes): string {
  if (Math.abs(bytes - limit) <= limit * 0.05 && bytes >= 1024 * 1024) {
    return `${(Math.ceil((bytes / (1024 * 1024)) * 10) / 10).toFixed(1)} MB`;
  }
  return formatFileSize(bytes);
}

/**
 * Sorts picked files into those that may upload and those refused, as the server would refuse
 * them: over 100 MB, empty, past the 10th on the message (the first ones are kept), folders.
 * `already` is how many files the message has.
 */
export function checkPicked(picked: Picked, already: number): Intake {
  const { fileBytes, perMessage } = FILE_LIMITS;
  const accepted: File[] = [];
  const refused: string[] = [];
  let full = false;
  for (const file of picked.files) {
    if (file.size > fileBytes) {
      refused.push(
        `${file.name} is ${refusalSize(file.size)}. Files can be up to ${formatFileSize(fileBytes)}.`,
      );
    } else if (file.size === 0) {
      refused.push(`${file.name} is empty.`);
    } else if (already + accepted.length >= perMessage) {
      full = true;
    } else {
      accepted.push(file);
    }
  }
  if (full) refused.push(`A message can carry up to ${perMessage} files.`);
  if (picked.folders.length > 0) refused.push(FOLDERS);
  return { accepted, refused };
}

/** Only `<img>` tags and space: what a browser's "Copy image" puts on the clipboard. */
export function htmlIsOnlyImages(html: string): boolean {
  if (!/<img\b/i.test(html)) return false;
  const text = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ");
  return text.trim() === "";
}

/** The parts of a clipboard the paste rule reads. */
export type Clipboard = Pick<DataTransfer, "files" | "getData"> &
  Partial<Pick<DataTransfer, "items">>;

/**
 * The paste rule: when the clipboard holds files, they are taken and its text ignored if the
 * text is empty, is only the files' names (a copy in Finder), or its HTML has nothing but
 * `<img>` tags (a browser's "Copy image"). Otherwise it is text that came with pictures (part
 * of a web page): null, and the text pastes as usual.
 */
export function takePastedFiles(clipboard: Clipboard): Picked | null {
  if (clipboard.files.length === 0) return null;
  const picked = clipboard.items
    ? splitTransferredFiles({ files: clipboard.files, items: clipboard.items })
    : { files: Array.from(clipboard.files), folders: [] };
  if (picked.files.length === 0 && picked.folders.length === 0) return null;
  const text = clipboard.getData("text/plain").trim();
  if (text === "") return picked;
  const names = [...picked.files, ...picked.folders].map((file) => file.name);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === names.length && lines.every((line) => names.includes(line))) return picked;
  const html = clipboard.getData("text/html");
  if (html !== "" && htmlIsOnlyImages(html)) return picked;
  return null;
}

const GENERIC_IMAGE = /^image\.(png|jpe?g)$/i;
const pad = (value: number) => String(value).padStart(2, "0");

/**
 * The browser names every pasted image "image.png". Such a file gets a dated name in local time,
 * "Screenshot 2026-12-20 at 14.32.05.png", so lists and the viewer don't fill with one name.
 */
export function screenshotName(name: string, at: Date): string {
  const match = GENERIC_IMAGE.exec(name);
  if (!match) return name;
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}.${pad(at.getMinutes())}.${pad(at.getSeconds())}`;
  return `Screenshot ${date} at ${time}.${match[1]!.toLowerCase()}`;
}

/** The file with a dated name when it has the browser's generic pasted-image name. */
export function renamePasted(file: File, at: Date): File {
  const name = screenshotName(file.name, at);
  if (name === file.name) return file;
  return new File([file], name, { type: file.type, lastModified: file.lastModified });
}

const HEIC_TYPE = /^image\/hei[cf]$/i;
const HEIC_NAME = /\.(heic|heif)$/i;

/** Whether a file is a HEIC or HEIF photo (an iPhone's camera format). */
export function isHeic(file: Pick<File, "type" | "name">): boolean {
  return HEIC_TYPE.test(file.type) || (file.type === "" && HEIC_NAME.test(file.name));
}

/** How the browser reads and writes pictures; tests pass their own. */
export interface ImageCodec {
  decode: (file: Blob) => Promise<{ width: number; height: number; close?: () => void }>;
  toJpeg: (image: unknown, width: number, height: number, quality: number) => Promise<Blob>;
}

async function canvasJpeg(image: unknown, width: number, height: number, quality: number) {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas");
    context.drawImage(image as CanvasImageSource, 0, 0);
    return await canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D canvas");
  context.drawImage(image as CanvasImageSource, 0, 0);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("No JPEG"))),
      "image/jpeg",
      quality,
    ),
  );
}

const browserCodec: ImageCodec = {
  decode: async (file) => await createImageBitmap(file),
  toJpeg: canvasJpeg,
};

/**
 * A HEIC photo as a JPEG (quality 0.9, the name ending in .jpg) when this browser can decode it
 * (Safari can); otherwise the file as it is, which uploads and shows as a card.
 */
export async function heicToJpeg(file: File, codec: ImageCodec = browserCodec): Promise<File> {
  if (!isHeic(file)) return file;
  if (codec === browserCodec && typeof createImageBitmap === "undefined") return file;
  try {
    const image = await codec.decode(file);
    try {
      const jpeg = await codec.toJpeg(image, image.width, image.height, 0.9);
      const base = HEIC_NAME.test(file.name) ? file.name.replace(HEIC_NAME, "") : file.name;
      return new File([jpeg], `${base}.jpg`, {
        type: "image/jpeg",
        lastModified: file.lastModified,
      });
    } finally {
      image.close?.();
    }
  } catch {
    return file;
  }
}

/** What the browser can read of a picked file before it uploads: a picture's or video's size, a length. */
export interface LocalMedia {
  width?: number;
  height?: number;
  durationMs?: number;
}

/**
 * Reads an image's natural size (after EXIF rotation, as the server stores it), or a video's
 * size and an audio or video file's length, from its local copy. Empty when the browser can't
 * tell within 5 s.
 */
export async function readLocalMedia(file: File, url: string): Promise<LocalMedia> {
  if (typeof document === "undefined") return {};
  const kind = file.type.split("/", 1)[0];
  if (kind === "image") {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
      return image.naturalWidth > 0
        ? { width: image.naturalWidth, height: image.naturalHeight }
        : {};
    } catch {
      return {};
    }
  }
  if (kind !== "video" && kind !== "audio") return {};
  const media = document.createElement(kind);
  media.preload = "metadata";
  media.muted = true;
  return await new Promise<LocalMedia>((resolve) => {
    const done = (value: LocalMedia) => {
      window.clearTimeout(timer);
      media.removeAttribute("src");
      media.load();
      resolve(value);
    };
    const timer = window.setTimeout(() => done({}), 5000);
    media.onloadedmetadata = () => {
      const found: LocalMedia = {};
      if (Number.isFinite(media.duration)) found.durationMs = Math.round(media.duration * 1000);
      if (media instanceof HTMLVideoElement && media.videoWidth > 0) {
        found.width = media.videoWidth;
        found.height = media.videoHeight;
      }
      done(found);
    };
    media.onerror = () => done({});
    media.src = url;
  });
}
