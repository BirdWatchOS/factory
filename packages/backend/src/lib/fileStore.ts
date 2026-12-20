// Where file bytes live: S3 in production (lib/s3.ts), a map in memory in tests
// (src/test/memoryFiles.ts). The runtime holds one store, or null when files are not set up here
// (a local run without the three settings): every file function then answers files_not_set_up.
//
// Mutations never call the store, because a mutation may run again (db/database.ts). Actions,
// routes, jobs and ctx.after tasks do.

export interface FileStore {
  /**
   * A signed upload form (a presigned POST) for one key, one exact size and one content type,
   * valid for `seconds`. expiresAt is in milliseconds.
   */
  presignPost(i: {
    key: string;
    type: string;
    size: number;
    seconds: number;
  }): Promise<{ url: string; fields: Record<string, string>; expiresAt: number }>;
  /** The object's size and ETag, or null when it is not there (S3 answers 404, or 403 without list rights). */
  head(key: string): Promise<{ size: number; etag: string } | null>;
  /**
   * Bytes 0 to `end` (inclusive) of the object, only while its ETag is ifMatch (else
   * FileChanged). FileMissing when it is not there.
   */
  getRange(key: string, i: { end: number; ifMatch: string }): Promise<Uint8Array>;
  /** The whole object, for previews (at most 30 MB). FileMissing when it is not there. */
  get(key: string): Promise<Uint8Array>;
  /** The object as a stream, or null when it is not there. */
  stream(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  /**
   * Copies an object, only while the source's ETag is ifMatch (else FileChanged), with this type.
   * FileMissing when the source is not there.
   */
  copy(i: { from: string; to: string; ifMatch: string; type: string }): Promise<{ etag: string }>;
  put(key: string, bytes: Uint8Array, type: string): Promise<void>;
  /** Deletes these keys (a missing key is no error). */
  remove(keys: string[]): Promise<void>;
  /**
   * A signed download link that lasts `seconds`, with the content type and disposition S3 sends.
   * expiresAt is in milliseconds.
   */
  signGet(
    key: string,
    i: { type: string; disposition: string; seconds: number },
  ): Promise<{ url: string; expiresAt: number }>;
}

/** A copy or ranged read refused because the object changed since it was checked (S3's 412). */
export class FileChanged extends Error {
  constructor(message = "The file changed while it was checked.") {
    super(message);
    this.name = "FileChanged";
  }
}

/** A read or copy of an object that is not there (S3's 404, or 403 without list rights). */
export class FileMissing extends Error {
  constructor(message = "The file is not there.") {
    super(message);
    this.name = "FileMissing";
  }
}

/**
 * A Content-Disposition value: inline or attachment, with the name as RFC 5987 UTF-8 (and a plain
 * ASCII fallback), so any name is safe in a header.
 */
export function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
