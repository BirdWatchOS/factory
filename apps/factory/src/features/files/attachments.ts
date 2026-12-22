// A message's files as pure data: the order they show in, their accessible summary, which ones
// the malware scan lets show, and the viewer's gallery. Shared by the attachment list, topic
// cards and tests.
import { type AttachmentKind, attachmentKind, KIND_ORDER } from "./file-icons";
import type { FileView } from "./file-urls";
import type { ViewerItem } from "./media-viewer-store";

/** A message's files in the order they show: the images (one group), then the rest by kind. */
export function groupAttachments(files: readonly FileView[]): {
  images: FileView[];
  rest: { kind: Exclude<AttachmentKind, "image">; file: FileView }[];
} {
  const images: FileView[] = [];
  const rest: { kind: Exclude<AttachmentKind, "image">; file: FileView }[] = [];
  for (const kind of KIND_ORDER) {
    for (const file of files) {
      if (attachmentKind(file) !== kind) continue;
      if (kind === "image") images.push(file);
      else rest.push({ kind, file });
    }
  }
  return { images, rest };
}

/** "3 attachments: chart.png, notes.txt, demo.mov", for a message's accessible name. */
export function attachmentsLabel(files: readonly Pick<FileView, "name">[]): string {
  if (files.length === 0) return "";
  const names = files.map((file) => file.name).join(", ");
  return `${files.length} ${files.length === 1 ? "attachment" : "attachments"}: ${names}`;
}

/** The images of a message as the viewer's gallery. */
export function viewerItems(images: readonly FileView[], author: string, at: number): ViewerItem[] {
  return images.map((file) => ({ file, author, at }));
}

/**
 * Whether the scan lets the file show as usual: scanning off, clean, or failed (shown with a
 * "Not scanned" mark on its card). A file being scanned, or blocked, shows as a status card.
 */
export function showsInline(file: Pick<FileView, "scan">): boolean {
  return file.scan === "off" || file.scan === "clean" || file.scan === "failed";
}
