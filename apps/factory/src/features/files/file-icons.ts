// What a file is, in words and icons: its kind (the shared rule in lib/fileRules.ts), the icon of
// its card, the short type label ("ZIP", "PDF"), its size as people read it ("4.1 MB"), and the
// language its first lines are highlighted in. Pure, so the tests and every files component agree.
import { CODE_LANGUAGES } from "@birdwatch/factory-ui/src/components/markdown-code";
import {
  extensionOf,
  type FileKind,
  fileKind,
  PREVIEW_TYPES,
  TEXT_NAMES,
} from "@birdwatch/factory-backend/lib/fileRules";
import {
  FileArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileVideoIcon,
  type LucideIcon,
} from "lucide-react";

import type { FileView } from "./file-urls";

const ARCHIVES = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "zst"]);
const SHEETS = new Set(["xls", "xlsx", "csv", "tsv", "ods", "numbers"]);
const DOCUMENTS = new Set(["pdf", "doc", "docx", "rtf", "odt", "pages", "txt", "md", "log"]);

/**
 * How a file shows in a message. "image" is an inline image (it has or will get a preview); an
 * image that never gets one (TIFF, HEIC, too large, failed three times) shows as a card ("other").
 */
export type AttachmentKind = FileKind;

export function attachmentKind(file: Pick<FileView, "type" | "name" | "preview">): AttachmentKind {
  const kind = fileKind(file.type, file.name);
  if (kind === "image" && (file.preview === "none" || !PREVIEW_TYPES.has(file.type))) {
    return "other";
  }
  // The server keeps the declared type when it could not tell better: a log sent as
  // application/octet-stream is still text by its name. SVG and HTML stay "other" (fileKind).
  if (kind === "other" && file.type === "application/octet-stream" && isTextFileName(file.name)) {
    return "text";
  }
  return kind;
}

function isTextFileName(name: string): boolean {
  return TEXT_NAMES.has(name) || LANGUAGE_BY_EXTENSION[extensionOf(name)] !== undefined;
}

/** The order attachments show in under a message: images (one group), video, audio, PDF, text, other. */
export const KIND_ORDER: readonly AttachmentKind[] = [
  "image",
  "video",
  "audio",
  "pdf",
  "text",
  "other",
];

/** The icons of file cards, by name (see fileIconName). */
export const FILE_ICONS = {
  archive: FileArchiveIcon,
  sheet: FileSpreadsheetIcon,
  image: FileImageIcon,
  video: FileVideoIcon,
  audio: FileAudioIcon,
  document: FileTextIcon,
  code: FileCodeIcon,
  file: FileIcon,
} satisfies Record<string, LucideIcon>;

/** Which icon a file's card shows. */
export function fileIconName(file: Pick<FileView, "type" | "name">): keyof typeof FILE_ICONS {
  const ext = extensionOf(file.name);
  if (ARCHIVES.has(ext) || file.type === "application/zip") return "archive";
  if (SHEETS.has(ext)) return "sheet";
  const kind = fileKind(file.type, file.name);
  if (kind === "image") return "image";
  if (kind === "video") return "video";
  if (kind === "audio") return "audio";
  if (kind === "pdf" || DOCUMENTS.has(ext)) return "document";
  if (kind === "text" || isTextFileName(file.name)) return "code";
  return "file";
}

const KIND_LABEL: Record<FileKind, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  pdf: "PDF",
  text: "Text",
  other: "File",
};

/** Extensions that name an image, video, audio or PDF file. */
const MEDIA_EXTENSIONS = new Set(
  [
    "png jpg jpeg gif webp avif bmp tif tiff heic heif",
    "mp4 m4v mov webm mkv avi mp3 m4a aac wav ogg oga flac opus pdf",
  ]
    .join(" ")
    .split(" "),
);

/**
 * The short type of a file: its extension in capitals ("ZIP"), or its kind ("Text", "File").
 * A name that claims an image, video, audio or PDF file whose bytes are not one (the server found
 * application/octet-stream in "photo.png") says what it is: "File".
 */
export function typeLabel(file: Pick<FileView, "type" | "name">): string {
  const ext = extensionOf(file.name);
  const kind = fileKind(file.type, file.name);
  if (MEDIA_EXTENSIONS.has(ext) && file.type !== "" && kind === "other") return KIND_LABEL.other;
  if (ext && ext.length <= 5 && /^[a-z0-9]+$/.test(ext)) return ext.toUpperCase();
  if (TEXT_NAMES.has(file.name)) return file.name;
  return KIND_LABEL[kind];
}

const UNITS = ["KB", "MB", "GB"] as const;

/**
 * A size as people read it, in binary units as the limits are ("100 MB" is 100 MiB): "512 bytes",
 * "45 KB", "2.4 MB". One decimal below 10, whole numbers above.
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  let value = bytes;
  let unit: (typeof UNITS)[number] = "KB";
  for (const next of UNITS) {
    value /= 1024;
    unit = next;
    if (value < 1024) break;
  }
  const shown = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  // 1023.6 KB rounds to "1024 KB": say "1 MB" instead.
  if (shown >= 1024 && unit !== "GB") return `1 ${UNITS[UNITS.indexOf(unit) + 1]}`;
  return `${shown} ${unit}`;
}

/** "4.1 MB ZIP", for a card's accessible name; "ZIP · 4.1 MB" is the visible line. */
export function sizeAndType(file: Pick<FileView, "type" | "name" | "size">): string {
  return `${formatFileSize(file.size)} ${typeLabel(file)}`;
}

/** A video or audio length: "0:42", "12:05", "1:02:03". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

// Extensions and names to the languages the Markdown code highlighter knows (Shiki's ids).
const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  txt: "",
  log: "log",
  md: "markdown",
  markdown: "markdown",
  json: "json",
  jsonl: "jsonl",
  ndjson: "jsonl",
  csv: "csv",
  tsv: "tsv",
  yaml: "yaml",
  yml: "yaml",
  xml: "xml",
  toml: "toml",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  properties: "properties",
  diff: "diff",
  patch: "diff",
  sh: "bash",
  bash: "bash",
  zsh: "zsh",
  fish: "fish",
  ps1: "powershell",
  ts: "ts",
  tsx: "tsx",
  mts: "ts",
  cts: "ts",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
  py: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
  css: "css",
  scss: "scss",
  less: "less",
  lua: "lua",
  r: "r",
  scala: "scala",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hs: "haskell",
  clj: "clojure",
  vue: "vue",
  svelte: "svelte",
  tf: "hcl",
  hcl: "hcl",
  proto: "proto",
  gradle: "groovy",
  dockerfile: "dockerfile",
};

const LANGUAGE_BY_NAME: Record<string, string> = {
  Dockerfile: "dockerfile",
  Makefile: "makefile",
  ".gitignore": "",
  ".dockerignore": "",
  ".editorconfig": "ini",
  ".env.example": "dotenv",
  Procfile: "",
  LICENSE: "",
  README: "",
  CHANGELOG: "",
};

const LANGUAGE_BY_TYPE: Record<string, string> = {
  "application/json": "json",
  "application/x-ndjson": "jsonl",
  "text/markdown": "markdown",
  "text/csv": "csv",
  "text/x-log": "log",
  "text/x-diff": "diff",
  "text/x-python": "python",
  "text/javascript": "js",
  "text/css": "css",
  "application/xml": "xml",
  "text/xml": "xml",
  "application/yaml": "yaml",
  "text/yaml": "yaml",
};

const KNOWN_LANGUAGES: ReadonlySet<string> = new Set(CODE_LANGUAGES);

/**
 * The highlighter language for a text file, from its name, its extension or its type: "ts" for
 * .ts, "log" for .log, "dockerfile" for Dockerfile. "" means plain text (no highlighting).
 */
export function languageFor(file: Pick<FileView, "type" | "name">): string {
  const language =
    LANGUAGE_BY_NAME[file.name] ??
    LANGUAGE_BY_EXTENSION[extensionOf(file.name)] ??
    LANGUAGE_BY_TYPE[file.type] ??
    "";
  return KNOWN_LANGUAGES.has(language) ? language : "";
}

/** Long lines wrap in logs and plain text; code keeps its lines and scrolls sideways. */
export function wrapsLines(file: Pick<FileView, "name">): boolean {
  const ext = extensionOf(file.name);
  return ext === "log" || ext === "txt" || PROSE_NAMES.has(file.name);
}

const PROSE_NAMES: ReadonlySet<string> = new Set(["LICENSE", "README", "CHANGELOG"]);
