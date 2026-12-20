// The file store on S3 (lib/fileStore.ts), Amazon's file storage (D142). In production the
// credentials come from Vercel's OIDC federation: the function's OIDC token is exchanged for the
// role AWS_ROLE_ARN's short-lived credentials (P145), so no AWS key is ever on Vercel. The bucket
// is FILES_BUCKET in FILES_REGION (always given: Vercel sets AWS_REGION to the function's region).
//
// A signed link or upload form stops working when the credentials that signed it end, so each
// signature gets credentials that outlive it by 2 minutes (freshCredentials).
import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { awsCredentialsProvider } from "@vercel/oidc-aws-credentials-provider";

import { FileChanged, FileMissing, type FileStore } from "./fileStore";

/** AWS credentials, as the SDK's credential providers return them. */
export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
}

export type CredentialSource = () => Promise<Credentials>;

export interface FreshCredentials {
  /** Credentials still valid `seconds` from now plus 2 minutes, fetched again when needed. */
  get(seconds: number): Promise<Credentials>;
}

/** The margin a signature's credentials must outlive it by. */
const MARGIN_SECONDS = 120;

/**
 * A memo over a credential source: each call says how long its signature must last, and gets the
 * cached credentials only when they outlive that by 2 minutes; otherwise it fetches new ones (one
 * fetch at a time). Credentials without an expiration never end.
 */
export function freshCredentials(
  source: CredentialSource,
  now: () => number = Date.now,
): FreshCredentials {
  let cached: Credentials | null = null;
  let fetching: Promise<Credentials> | null = null;
  const lasts = (c: Credentials, until: number) => !c.expiration || c.expiration.getTime() >= until;
  return {
    async get(seconds) {
      const until = now() + (seconds + MARGIN_SECONDS) * 1000;
      if (cached && lasts(cached, until)) return cached;
      fetching ??= source()
        .then((fetched) => {
          cached = fetched;
          return fetched;
        })
        .finally(() => {
          fetching = null;
        });
      return await fetching;
    },
  };
}

/** The HTTP status of an S3 error, and its name. */
function statusOf(error: unknown): { status: number | undefined; name: string } {
  const e = error as { $metadata?: { httpStatusCode?: number }; name?: unknown } | null;
  return {
    status: e?.$metadata?.httpStatusCode,
    name: typeof e?.name === "string" ? e.name : "",
  };
}

/** Not there: 404, or 403, which S3 answers for a missing key when the role may not list. */
function isMissing(error: unknown): boolean {
  const { status, name } = statusOf(error);
  return (
    status === 404 ||
    status === 403 ||
    name === "NotFound" ||
    name === "NoSuchKey" ||
    name === "Forbidden" ||
    name === "AccessDenied"
  );
}

function isChanged(error: unknown): boolean {
  const { status, name } = statusOf(error);
  return status === 412 || name === "PreconditionFailed";
}

/** The most keys one DeleteObjects call takes. */
export const DELETE_BATCH = 1000;

export interface S3StoreOptions {
  region: string;
  bucket: string;
  credentials: FreshCredentials;
  now?: () => number;
}

/** The file store on one bucket. */
export function createS3Store(options: S3StoreOptions): FileStore {
  const { region, bucket, credentials } = options;
  const now = options.now ?? Date.now;
  // Reads, copies and deletes: credentials that last the call (a few seconds) plus the margin.
  const client = new S3Client({ region, credentials: () => credentials.get(0) });
  // Signatures: a client per set of credentials, so each signature gets credentials that outlive it.
  const signers = new WeakMap<Credentials, S3Client>();
  const signerFor = async (seconds: number): Promise<S3Client> => {
    const creds = await credentials.get(seconds);
    let signer = signers.get(creds);
    if (!signer) {
      signer = new S3Client({ region, credentials: creds });
      signers.set(creds, signer);
    }
    return signer;
  };
  const copySource = (key: string) =>
    `${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

  return {
    async presignPost({ key, type, size, seconds }) {
      const signer = await signerFor(seconds);
      const expiresAt = now() + seconds * 1000;
      const { url, fields } = await createPresignedPost(signer, {
        Bucket: bucket,
        Key: key,
        Conditions: [
          ["content-length-range", size, size],
          ["eq", "$Content-Type", type],
        ],
        Fields: { "Content-Type": type, success_action_status: "204" },
        Expires: seconds,
      });
      return { url, fields, expiresAt };
    },

    async head(key) {
      try {
        const out = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: out.ContentLength ?? 0, etag: out.ETag ?? "" };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },

    async getRange(key, { end, ifMatch }) {
      try {
        const out = await client.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: key,
            Range: `bytes=0-${end}`,
            IfMatch: ifMatch,
          }),
        );
        return out.Body ? await out.Body.transformToByteArray() : new Uint8Array();
      } catch (error) {
        if (isChanged(error)) throw new FileChanged();
        if (isMissing(error)) throw new FileMissing();
        throw error;
      }
    },

    async get(key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return out.Body ? await out.Body.transformToByteArray() : new Uint8Array();
      } catch (error) {
        if (isMissing(error)) throw new FileMissing();
        throw error;
      }
    },

    async stream(key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!out.Body) return null;
        return { body: out.Body.transformToWebStream(), size: out.ContentLength ?? 0 };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },

    async copy({ from, to, ifMatch, type }) {
      try {
        const out = await client.send(
          new CopyObjectCommand({
            Bucket: bucket,
            Key: to,
            CopySource: copySource(from),
            CopySourceIfMatch: ifMatch,
            MetadataDirective: "REPLACE",
            ContentType: type,
          }),
        );
        return { etag: out.CopyObjectResult?.ETag ?? "" };
      } catch (error) {
        if (isChanged(error)) throw new FileChanged();
        if (isMissing(error)) throw new FileMissing();
        throw error;
      }
    },

    async put(key, bytes, type) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: type }),
      );
    },

    async remove(keys) {
      const unique = [...new Set(keys.filter((k) => k.length > 0))];
      for (let i = 0; i < unique.length; i += DELETE_BATCH) {
        const batch = unique.slice(i, i + DELETE_BATCH);
        const out = await client.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
          }),
        );
        const failed = out.Errors ?? [];
        if (failed.length > 0) {
          throw new Error(
            `S3 kept ${failed.length} of ${batch.length} objects: ${failed[0]?.Code ?? "unknown"}.`,
          );
        }
      }
    },

    async signGet(key, { type, disposition, seconds }) {
      const signer = await signerFor(seconds);
      const expiresAt = now() + seconds * 1000;
      const url = await getSignedUrl(
        signer,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentType: type,
          ResponseContentDisposition: disposition,
          ResponseCacheControl: `private, max-age=${seconds}`,
        }),
        { expiresIn: seconds },
      );
      return { url, expiresAt };
    },
  };
}

/** The settings files need. Names only ever leave this file, never values. */
const REQUIRED = ["AWS_ROLE_ARN", "FILES_BUCKET", "FILES_REGION"] as const;

export type FilesConfig =
  | { ok: true; roleArn: string; bucket: string; region: string }
  | { ok: false; missing: string[] };

/** The three file settings, or the names of the missing ones. */
export function filesConfig(env: Record<string, string | undefined> = process.env): FilesConfig {
  const missing: string[] = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    roleArn: env.AWS_ROLE_ARN!,
    bucket: env.FILES_BUCKET!,
    region: env.FILES_REGION!,
  };
}

/** The S3 store from the environment, or null (files are off) when a setting is missing. */
export function productionFileStore(): FileStore | null {
  const config = filesConfig();
  if (!config.ok) {
    console.warn(`File uploads are off: missing settings ${config.missing.join(", ")}.`);
    return null;
  }
  const source = awsCredentialsProvider({
    roleArn: config.roleArn,
    clientConfig: { region: config.region },
  });
  return createS3Store({
    region: config.region,
    bucket: config.bucket,
    credentials: freshCredentials(source),
  });
}
