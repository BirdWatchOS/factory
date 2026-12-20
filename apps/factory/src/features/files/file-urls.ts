// The addresses of a file, all on the session file route (GET /api/files/<id>,
// apps/factory/src/server/files-api.ts), which checks the read rule on every request:
//
// - the original: a 302 to a 5-minute S3 link, inline for the safe types, else a download;
// - ?download=1: always a download;
// - ?preview=1: the WebP preview, which the browser may keep for a day and check in the background;
// - ?link=1: JSON { url, expiresAt, file } for code that fetches the bytes itself (text cards,
//   the file page's full text and PDF).
//
// Each address also carries the session's file tag (?s=, lib/file-tag.ts), so a new session never
// reuses what the browser kept in memory for the last one.
//
// "Open" goes to the file page (/files/<id>, features/files/file-page.tsx) in a new tab: one file
// at full size at an address that never expires. It is offered for the files the page shows
// (images, video, audio, PDF and text; opensOnFilePage); for any other file the page would only
// offer the download.
import type { MessageView } from "~/lib/board";
import { fileTag } from "~/lib/file-tag";

import { attachmentKind } from "./file-icons";

/** A file as a message carries it (lib/validators.ts fileViewV). */
export type FileView = NonNullable<MessageView["attachments"]>[number];

/**
 * A file's address on the session file route, with the session's file tag last. The server
 * ignores the tag; it makes each session's addresses its own, so a browser that kept a file in
 * memory for an earlier session (which Clear-Site-Data may not reach) asks the server again.
 */
export function fileUrl(id: string, query: Record<string, string> = {}, tag = fileTag()): string {
  const params = new URLSearchParams(query);
  if (tag !== "") params.set("s", tag);
  const search = params.toString();
  return `/api/files/${encodeURIComponent(id)}${search === "" ? "" : `?${search}`}`;
}

export function originalUrl(id: string): string {
  return fileUrl(id);
}

export function previewUrl(id: string): string {
  return fileUrl(id, { preview: "1" });
}

export function downloadUrl(id: string): string {
  return fileUrl(id, { download: "1" });
}

export function linkUrl(id: string): string {
  return fileUrl(id, { link: "1" });
}

/** Where "Open" goes: the file page, /files/<id>. */
export function openUrl(id: string): string {
  return `/files/${encodeURIComponent(id)}`;
}

/** Whether the file page shows the file itself (so "Open" is offered), not only a download. */
export function opensOnFilePage(file: Pick<FileView, "type" | "name" | "preview">): boolean {
  return attachmentKind(file) !== "other";
}

/** The original again with a fresh query, so the browser asks for a new S3 link. */
export function freshOriginalUrl(id: string, attempt: number): string {
  return fileUrl(id, { fresh: String(attempt) });
}

/** The ?link=1 answer. */
export interface FileLink {
  url: string;
  expiresAt: number;
}

/** A fresh S3 link for a file, for code that reads its bytes. */
export async function fetchFileLink(id: string, signal?: AbortSignal): Promise<FileLink> {
  const response = await fetch(linkUrl(id), {
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new Error(`File link answered ${response.status}`);
  const body = (await response.json()) as Partial<FileLink>;
  if (typeof body.url !== "string" || typeof body.expiresAt !== "number") {
    throw new Error("File link answered without a URL");
  }
  return { url: body.url, expiresAt: body.expiresAt };
}
