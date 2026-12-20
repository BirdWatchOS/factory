// The files this tab uploaded, by file ID, for the life of the tab: the name, the file as messages
// carry it, and for images and videos the local copy (a blob: URL of the picked file) with its
// size in pixels. A message sent from this tab shows its files from these copies, before and after
// the server stores it, so the stored row draws the same pixels with no flash and no request. The
// composer's upload queue (upload-store.ts) fills it when an upload finishes. Nothing here is ever
// sent anywhere.
import type { FileView } from "./file-urls";

export interface LocalFile {
  name: string;
  /** A blob: URL of the picked file, for images and videos. */
  url?: string;
  /** The image's natural size, which equals the stored size after EXIF rotation. */
  width?: number;
  height?: number;
  /** The file as the upload finish answered it, for a pending message's attachments. */
  view?: FileView;
}

const files = new Map<string, LocalFile>();

/** Remembers a file this tab uploaded. */
export function rememberLocalFile(id: string, file: LocalFile): void {
  files.set(id, file);
}

/** The tab's own copy of a file, if this tab uploaded it. */
export function localFile(id: string): LocalFile | undefined {
  return files.get(id);
}

/** The local blob: URL of an image or video, if this tab has one. */
export function localPreview(id: string): string | undefined {
  return files.get(id)?.url;
}

/** The file as this tab uploaded it, for a message about to be sent. */
export function localFileView(id: string): FileView | undefined {
  return files.get(id)?.view;
}

/** The files of a send, as this tab uploaded them, for its pending row; unknown IDs are left out. */
export function localFileViews(ids: readonly string[] | undefined): FileView[] {
  return (ids ?? []).flatMap((id) => {
    const view = files.get(id)?.view;
    return view ? [view] : [];
  });
}

/** Forgets every local copy (and frees its memory). For tests and sign-out. */
export function forgetLocalFiles(): void {
  for (const file of files.values()) {
    if (file.url) URL.revokeObjectURL(file.url);
  }
  files.clear();
}
