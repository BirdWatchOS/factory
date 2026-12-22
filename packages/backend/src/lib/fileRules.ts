// The rules for files (docs/plans/board/12-completeness.md#files-and-uploads) that the server and
// the web app share: the limits, file IDs, cleaning names and types, and which types show inline,
// get a preview or show as text. Pure: the web app imports it too, so the browser refuses what the
// server would refuse before any request.
import { base32nopad } from "@scure/base";

import { CONTROL } from "./validate";

/**
 * Fixed limits for now (Proposed). Settings → Workspace may later let owners lower them per
 * board: every check reads them through fileLimits(board).
 */
export const FILE_LIMITS = {
  /** Bytes in one file: 100 MiB. */
  fileBytes: 104_857_600,
  /** Files one message carries. */
  perMessage: 10,
  /** Characters in a file name. */
  nameChars: 255,
  /** Upload forms one principal may hold at once (pending files whose form has not ended). */
  liveForms: 20,
  /** Upload starts one principal may make in an hour. */
  startsPerHour: 300,
  /** Bytes in a profile photo: 10 MiB. */
  photoBytes: 10_485_760,
  /** Images with more pixels than this get no preview. */
  previewPixels: 50_000_000,
  /** Images larger than this get no preview: 30 MiB. */
  previewBytes: 31_457_280,
  /** Bytes of text upload_file takes in one call: 50 KB. */
  uploadTextBytes: 51_200,
  /** How long a download link lasts. */
  linkSeconds: 300,
  /** The shortest and longest upload form lifetimes (formSeconds). */
  minFormSeconds: 600,
  maxFormSeconds: 3_000,
  /** The slowest upload a form waits for: about 0.33 Mbit/s. */
  slowestBytesPerSecond: 40_960,
} as const;

export type FileLimits = typeof FILE_LIMITS;

/** The limits on one board. The same everywhere today; owner limits change only this. */
export function fileLimits(_board?: unknown): FileLimits {
  return FILE_LIMITS;
}

/**
 * How long an upload form for `size` bytes stays valid (its form lifetime): 10 minutes up to about
 * 23 MiB, then long enough for an upload at about 0.33 Mbit/s, at most 50 minutes.
 */
export function formSeconds(size: number): number {
  const { minFormSeconds, maxFormSeconds, slowestBytesPerSecond } = FILE_LIMITS;
  return Math.min(
    maxFormSeconds,
    Math.max(minFormSeconds, Math.ceil(size / slowestBytesPerSecond)),
  );
}

/** A file's ID: att_ and 16 base32 characters (10 random bytes). */
export const ATTACHMENT_ID = /^att_[a-z2-7]{16}$/;

export function newFileId(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return `att_${base32nopad.encode(bytes).toLowerCase()}`;
}

const CONTROLS = new RegExp(CONTROL.source, "gu");
/**
 * C1 controls and the bidirectional marks, embeddings, overrides and isolates: a right-to-left
 * override can make "invoice\u202Efdp.exe" read as "invoiceexe.pdf".
 */
const HIDDEN = /[\u0080-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/**
 * A file name as stored and shown: the last part of a path, NFC, no control characters and no
 * bidirectional controls, trimmed, at most 255 characters with its extension kept. An empty name
 * becomes "file".
 */
export function cleanFileName(raw: string): string {
  const last = raw.split(/[/\\]/).pop() ?? "";
  const name = last.normalize("NFC").replace(CONTROLS, "").replace(HIDDEN, "").trim();
  if (name === "" || name === "." || name === "..") return "file";
  const chars = Array.from(name);
  const max = FILE_LIMITS.nameChars;
  if (chars.length <= max) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? Array.from(name.slice(dot)) : [];
  if (ext.length === 0 || ext.length > 32) return chars.slice(0, max).join("");
  return (
    chars
      .slice(0, max - ext.length)
      .join("")
      .trimEnd() + ext.join("")
  );
}

/** Characters S3 advises against in object keys, swapped for "-" in keyFileName. */
const KEY_AVOID = /[{}^%`[\]"<>~#|]/gu;
/** The most bytes of a name kept at the end of a stored file's key (S3 allows 1024 in all). */
const KEY_NAME_BYTES = 200;

/**
 * A cleaned file name (cleanFileName) as the last part of its stored key. A browser's PDF viewer
 * titles a PDF without a title of its own by the last part of its link, so the link to the bytes
 * ends in the file's name. A name too long for the key becomes "file" with its extension.
 */
export function keyFileName(name: string): string {
  const safe = name.replace(KEY_AVOID, "-");
  if (new TextEncoder().encode(safe).length <= KEY_NAME_BYTES) return safe;
  const dot = safe.lastIndexOf(".");
  const ext = dot > 0 ? safe.slice(dot) : "";
  return new TextEncoder().encode(ext).length <= 32 ? `file${ext}` : "file";
}

const MIME = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;
const TYPE_ALIASES: Record<string, string> = {
  "audio/x-m4a": "audio/mp4",
  "image/jpg": "image/jpeg",
};

/**
 * A declared content type as stored: lower case, parameters dropped, a few aliases mapped (m4a
 * audio as audio/mp4), and application/octet-stream when it is empty or not a plain type.
 */
export function normalizeType(declared: string): string {
  const type = (declared.split(";", 1)[0] ?? "").trim().toLowerCase();
  if (type.length === 0 || type.length > 127 || !MIME.test(type)) {
    return "application/octet-stream";
  }
  return TYPE_ALIASES[type] ?? type;
}

/** The images that get a preview: PNG, JPEG, GIF, WebP and AVIF. */
export const PREVIEW_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);

/** Types a download link sends inline. Everything else, SVG and HTML included, downloads. */
export const INLINE_TYPES: ReadonlySet<string> = new Set([
  ...PREVIEW_TYPES,
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "audio/flac",
  "application/pdf",
]);

/** Types a profile photo may have. */
export const PHOTO_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

/** Text types that show their first lines. HTML and SVG are never among them. */
export const TEXT_TYPES: ReadonlySet<string> = new Set([
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "text/csv",
  "text/tab-separated-values",
  "text/xml",
  "text/yaml",
  "text/x-yaml",
  "text/x-log",
  "text/x-diff",
  "text/x-patch",
  "text/x-shellscript",
  "text/x-python",
  "text/x-typescript",
  "text/x-c",
  "text/x-c++",
  "text/x-java",
  "text/x-go",
  "text/x-rust",
  "text/x-sql",
  "text/javascript",
  "text/css",
  "application/json",
  "application/x-ndjson",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/x-sh",
  "application/javascript",
  "application/typescript",
  "application/sql",
  "application/x-diff",
  "application/x-patch",
]);

/** Extensions of text files, including the code extensions the web app highlights. */
export const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "txt",
  "log",
  "md",
  "markdown",
  "json",
  "jsonl",
  "ndjson",
  "csv",
  "tsv",
  "yaml",
  "yml",
  "xml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "diff",
  "patch",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "swift",
  "c",
  "h",
  "cc",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sql",
  "graphql",
  "gql",
  "css",
  "scss",
  "less",
  "lua",
  "r",
  "scala",
  "dart",
  "ex",
  "exs",
  "erl",
  "hs",
  "clj",
  "vue",
  "svelte",
  "tf",
  "hcl",
  "proto",
  "gradle",
  "properties",
  "dockerfile",
]);

/** Names of text files that have no text extension. */
export const TEXT_NAMES: ReadonlySet<string> = new Set([
  "Dockerfile",
  "Makefile",
  ".gitignore",
  ".dockerignore",
  ".editorconfig",
  ".env.example",
  "LICENSE",
  "README",
  "CHANGELOG",
  "Procfile",
]);

/** Types that are never text previews, whatever their name says. */
const NEVER_TEXT: ReadonlySet<string> = new Set(["text/html", "image/svg+xml"]);

/** A name's extension in lower case, without the dot, or "" when it has none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Does the name say text: a text extension, or a known name such as Dockerfile? */
export function isTextName(name: string): boolean {
  return TEXT_NAMES.has(name) || TEXT_EXTENSIONS.has(extensionOf(name));
}

/** Is this a text type (TEXT_TYPES)? HTML and SVG never are. */
export function isTextType(type: string): boolean {
  return TEXT_TYPES.has(type) && !NEVER_TEXT.has(type);
}

export type FileKind = "image" | "video" | "audio" | "pdf" | "text" | "other";

/**
 * What kind of file this is, for views, filters and icons. The type decides; the name only when
 * the type is empty (a browser that does not know the file, before upload). SVG is "other": it
 * always downloads.
 */
export function fileKind(type: string, name = ""): FileKind {
  if (type === "") return isTextName(name) ? "text" : "other";
  if (type === "image/svg+xml") return "other";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "pdf";
  if (isTextType(type)) return "text";
  return "other";
}
