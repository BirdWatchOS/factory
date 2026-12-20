// The files this tab uploaded, by file ID, for the life of the tab: the name, and for images and
// videos the local copy (a blob: URL of the picked file) with its size in pixels. A message sent
// from this tab shows its files from these copies, before and after the server stores it, so the
// stored row draws the same pixels with no flash and no request. Nothing fills it yet: the
// composer's upload queue will, once attaching from the composer is built. Nothing here is ever
// sent anywhere.

export interface LocalFile {
  name: string;
  /** A blob: URL of the picked file, for images and videos. */
  url?: string;
  /** The image's natural size, which equals the stored size after EXIF rotation. */
  width?: number;
  height?: number;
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

/** Forgets every local copy (and frees its memory). For tests and sign-out. */
export function forgetLocalFiles(): void {
  for (const file of files.values()) {
    if (file.url) URL.revokeObjectURL(file.url);
  }
  files.clear();
}
