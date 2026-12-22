// Uploading a profile photo's original: the upload start (people.startPhoto), then the post
// straight to S3 with its upload form (features/files/upload.ts), with progress. The caller then
// calls people.setPhoto with the file and the crop, which finishes the upload and makes the photo.
import { callNow } from "~/data/call";
import { api } from "~/lib/api";

import { postToForm, UploadAbortedError, UploadNetworkError, UploadRefusedError } from "./upload";

/** What the Photo row says when the post to S3 fails. */
export const PHOTO_UPLOAD_FAILED = "The photo didn't upload. Check your connection and try again.";

/** Whether an error came from the post to S3 rather than from the board. */
export function isUploadError(error: unknown): boolean {
  return (
    error instanceof UploadNetworkError ||
    error instanceof UploadRefusedError ||
    error instanceof UploadAbortedError
  );
}

/**
 * Uploads `file` and returns its file ID. `onProgress` gets the part sent, from 0 to 1. The upload
 * start's idempotency key makes a retried start answer the same upload.
 */
export async function uploadPhotoFile(
  file: File,
  type: string,
  onProgress: (sent: number) => void,
): Promise<string> {
  const started = await callNow("action", api.people.startPhoto, {
    name: file.name,
    type,
    size: file.size,
    idempotencyKey: crypto.randomUUID(),
  });
  if (started.state === "pending") {
    await postToForm(started, file, {
      signal: new AbortController().signal,
      onProgress: (loaded) => onProgress(file.size > 0 ? loaded / file.size : 1),
    });
  }
  onProgress(1);
  return started.id;
}
