// A file store in memory for the tests (lib/fileStore.ts), as SendGrid is faked: objects live in a
// Map with an MD5 ETag as S3 makes them. upload() acts as the browser's (or curl's) post of a
// signed form, and enforces the form's exact size, type and expiry against the clock. fail()
// makes the next calls of one operation throw; removed lists every deleted key.
import { createHash } from "node:crypto";

import { FileChanged, FileMissing, type FileStore } from "../lib/fileStore";

export interface StoredObject {
  bytes: Uint8Array;
  type: string;
  etag: string;
}

export type FileOp = keyof FileStore;

export interface MemoryFiles extends FileStore {
  /** Every object by key. */
  objects: Map<string, StoredObject>;
  /** Posts bytes with a form's fields, as a browser would. Throws as S3 would refuse it. */
  upload(fields: Record<string, string>, bytes: Uint8Array | string): Promise<void>;
  /** Makes the next `times` calls of op throw `error` (an S3-like 500 by default). */
  fail(op: FileOp, times?: number, error?: Error): void;
  /** Every key remove() deleted, in order. */
  removed: string[];
  /** Every operation called, in order, for "nothing touched S3" checks. */
  calls: FileOp[];
}

/** The URL every fake form posts to. */
export const FAKE_UPLOAD_URL = "https://files.test/upload";

function s3Error(name: string, status: number): Error {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
}

function etagOf(bytes: Uint8Array): string {
  return `"${createHash("md5").update(bytes).digest("hex")}"`;
}

type Policy = { key: string; size: number; type: string; expiresAt: number };

export function memoryFiles(options: { now?: () => number } = {}): MemoryFiles {
  const now = options.now ?? (() => Date.now());
  const objects = new Map<string, StoredObject>();
  const failures = new Map<FileOp, { times: number; error: Error }>();
  const removed: string[] = [];
  const calls: FileOp[] = [];

  const enter = (op: FileOp) => {
    calls.push(op);
    const failure = failures.get(op);
    if (failure && failure.times > 0) {
      failure.times -= 1;
      throw failure.error;
    }
  };
  const found = (key: string): StoredObject => {
    const object = objects.get(key);
    if (!object) throw new FileMissing();
    return object;
  };

  return {
    objects,
    removed,
    calls,

    fail(op, times = 1, error = s3Error("InternalError", 500)) {
      failures.set(op, { times, error });
    },

    async upload(fields, raw) {
      const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
      const policy = JSON.parse(
        Buffer.from(fields.policy ?? "", "base64").toString("utf8"),
      ) as Policy;
      if (fields.key !== policy.key) throw s3Error("AccessDenied", 403);
      if (now() > policy.expiresAt) throw s3Error("AccessDenied", 403);
      if (bytes.length !== policy.size) throw s3Error("EntityTooLarge", 400);
      if (fields["Content-Type"] !== policy.type) throw s3Error("AccessDenied", 403);
      objects.set(policy.key, { bytes, type: policy.type, etag: etagOf(bytes) });
    },

    async presignPost({ key, type, size, seconds }) {
      enter("presignPost");
      const expiresAt = now() + seconds * 1000;
      const policy: Policy = { key, size, type, expiresAt };
      return {
        url: FAKE_UPLOAD_URL,
        fields: {
          key,
          "Content-Type": type,
          success_action_status: "204",
          policy: Buffer.from(JSON.stringify(policy)).toString("base64"),
        },
        expiresAt,
      };
    },

    async head(key) {
      enter("head");
      const object = objects.get(key);
      return object ? { size: object.bytes.length, etag: object.etag } : null;
    },

    async getRange(key, { end, ifMatch }) {
      enter("getRange");
      const object = found(key);
      if (object.etag !== ifMatch) throw new FileChanged();
      return object.bytes.slice(0, end + 1);
    },

    async get(key) {
      enter("get");
      return found(key).bytes.slice();
    },

    async stream(key) {
      enter("stream");
      const object = objects.get(key);
      if (!object) return null;
      const bytes = object.bytes.slice();
      return {
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        size: bytes.length,
      };
    },

    async copy({ from, to, ifMatch, type }) {
      enter("copy");
      const object = found(from);
      if (object.etag !== ifMatch) throw new FileChanged();
      objects.set(to, { bytes: object.bytes.slice(), type, etag: object.etag });
      return { etag: object.etag };
    },

    async put(key, bytes, type) {
      enter("put");
      objects.set(key, { bytes: bytes.slice(), type, etag: etagOf(bytes) });
    },

    async remove(keys) {
      enter("remove");
      for (const key of keys) {
        removed.push(key);
        objects.delete(key);
      }
    },

    async signGet(key, { type, disposition, seconds }) {
      enter("signGet");
      const expiresAt = now() + seconds * 1000;
      const query = new URLSearchParams({ type, disposition, exp: String(expiresAt) });
      return { url: `https://files.test/${key}?${query}`, expiresAt };
    },
  };
}
