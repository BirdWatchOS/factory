// The S3 store without a network: the client's send is mocked per command to check how each S3
// answer maps, and the two signers run for real with fake credentials (signing is pure).
import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { afterEach, describe, expect, test, vi } from "vitest";

import { contentDisposition, FileChanged, FileMissing } from "./fileStore";
import { type Credentials, createS3Store, DELETE_BATCH, filesConfig, freshCredentials } from "./s3";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const fake: Credentials = { accessKeyId: "AKIDTESTONLY", secretAccessKey: "not-a-secret" };

function store(now = () => NOW) {
  return createS3Store({
    region: "us-east-2",
    bucket: "factory-files-test",
    credentials: freshCredentials(async () => fake, now),
    now,
  });
}

function s3Error(name: string, status: number): Error {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
}

/** Mocks the client's send: each call gets the command, and answers what answer returns. */
function mockSend(answer: (command: unknown) => unknown) {
  return vi
    .spyOn(S3Client.prototype, "send")
    .mockImplementation(async (command: unknown) => await answer(command));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("S3 answers", () => {
  test("head answers null for 404 and 403 (no list rights), and throws anything else", async () => {
    const s = store();
    mockSend(() => {
      throw s3Error("NotFound", 404);
    });
    expect(await s.head("incoming/b/att_x")).toBe(null);
    vi.restoreAllMocks();
    mockSend(() => {
      throw s3Error("Forbidden", 403);
    });
    expect(await s.head("incoming/b/att_x")).toBe(null);
    vi.restoreAllMocks();
    mockSend(() => {
      throw s3Error("InternalError", 500);
    });
    await expect(s.head("incoming/b/att_x")).rejects.toThrow("InternalError");
    vi.restoreAllMocks();
    const send = mockSend(() => ({ ContentLength: 12, ETag: '"abc"' }));
    expect(await s.head("incoming/b/att_x")).toEqual({ size: 12, etag: '"abc"' });
    const command = send.mock.calls[0]![0] as HeadObjectCommand;
    expect(command).toBeInstanceOf(HeadObjectCommand);
    expect(command.input).toEqual({ Bucket: "factory-files-test", Key: "incoming/b/att_x" });
  });

  test("a 412 on a copy or a ranged read is FileChanged", async () => {
    const s = store();
    mockSend(() => {
      throw s3Error("PreconditionFailed", 412);
    });
    await expect(
      s.copy({ from: "incoming/b/att_x", to: "attachment/b/att_x", ifMatch: '"e"', type: "a/b" }),
    ).rejects.toBeInstanceOf(FileChanged);
    await expect(s.getRange("incoming/b/att_x", { end: 9, ifMatch: '"e"' })).rejects.toBeInstanceOf(
      FileChanged,
    );
  });

  test("a 404 or 403 on a copy, a ranged read or a read is FileMissing", async () => {
    const s = store();
    for (const [name, status] of [
      ["NoSuchKey", 404],
      ["AccessDenied", 403],
    ] as const) {
      mockSend(() => {
        throw s3Error(name, status);
      });
      await expect(
        s.copy({ from: "incoming/b/att_x", to: "attachment/b/att_x", ifMatch: '"e"', type: "a/b" }),
      ).rejects.toBeInstanceOf(FileMissing);
      await expect(
        s.getRange("incoming/b/att_x", { end: 9, ifMatch: '"e"' }),
      ).rejects.toBeInstanceOf(FileMissing);
      await expect(s.get("attachment/b/att_x")).rejects.toBeInstanceOf(FileMissing);
      vi.restoreAllMocks();
    }
  });

  test("copy only while the ETag matches, replacing the metadata with the checked type", async () => {
    const send = mockSend(() => ({ CopyObjectResult: { ETag: '"new"' } }));
    const out = await store().copy({
      from: "incoming/b/att_x",
      to: "attachment/b/att_x",
      ifMatch: '"e"',
      type: "image/png",
    });
    expect(out).toEqual({ etag: '"new"' });
    const command = send.mock.calls[0]![0] as CopyObjectCommand;
    expect(command).toBeInstanceOf(CopyObjectCommand);
    expect(command.input).toEqual({
      Bucket: "factory-files-test",
      Key: "attachment/b/att_x",
      CopySource: "factory-files-test/incoming/b/att_x",
      CopySourceIfMatch: '"e"',
      MetadataDirective: "REPLACE",
      ContentType: "image/png",
    });
  });

  test("a ranged read asks for the bytes with If-Match", async () => {
    const send = mockSend(() => ({
      Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) },
    }));
    expect(await store().getRange("k", { end: 65_535, ifMatch: '"e"' })).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    const command = send.mock.calls[0]![0] as GetObjectCommand;
    expect(command.input).toMatchObject({ Range: "bytes=0-65535", IfMatch: '"e"' });
  });

  test("remove deletes in batches of 1,000 and fails when S3 keeps any", async () => {
    const send = mockSend(() => ({}));
    const keys = Array.from({ length: 2_500 }, (_, i) => `k${i}`);
    await store().remove([...keys, "k0", ""]);
    expect(send).toHaveBeenCalledTimes(3);
    const sizes = send.mock.calls.map(
      (c) => (c[0] as DeleteObjectsCommand).input.Delete?.Objects?.length,
    );
    expect(sizes).toEqual([DELETE_BATCH, DELETE_BATCH, 500]);
    expect((send.mock.calls[0]![0] as DeleteObjectsCommand).input.Delete?.Quiet).toBe(true);
    vi.restoreAllMocks();
    mockSend(() => ({ Errors: [{ Key: "k1", Code: "AccessDenied" }] }));
    await expect(store().remove(["k1"])).rejects.toThrow("AccessDenied");
  });
});

describe("signing", () => {
  test("an upload form fixes the exact size, the type and its lifetime", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const form = await store().presignPost({
      key: "incoming/b/att_x",
      type: "image/png",
      size: 1234,
      seconds: 600,
    });
    expect(form.url).toBe("https://factory-files-test.s3.us-east-2.amazonaws.com/");
    expect(form.expiresAt).toBe(NOW + 600_000);
    expect(form.fields).toMatchObject({
      key: "incoming/b/att_x",
      "Content-Type": "image/png",
      success_action_status: "204",
    });
    const policy = JSON.parse(Buffer.from(form.fields.Policy!, "base64").toString("utf8")) as {
      expiration: string;
      conditions: unknown[];
    };
    expect(Date.parse(policy.expiration)).toBe(NOW + 600_000);
    expect(policy.conditions).toContainEqual(["content-length-range", 1234, 1234]);
    expect(policy.conditions).toContainEqual(["eq", "$Content-Type", "image/png"]);
    expect(policy.conditions).toContainEqual({ key: "incoming/b/att_x" });
  });

  test("a download link carries the type, the disposition and a 5-minute cache and life", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const disposition = contentDisposition("attachment", "Bericht über Ärger.pdf");
    const link = await store().signGet("attachment/b/att_x", {
      type: "application/pdf",
      disposition,
      seconds: 300,
    });
    expect(link.expiresAt).toBe(NOW + 300_000);
    const url = new URL(link.url);
    expect(url.host).toBe("factory-files-test.s3.us-east-2.amazonaws.com");
    expect(url.pathname).toBe("/attachment/b/att_x");
    expect(url.searchParams.get("response-content-type")).toBe("application/pdf");
    expect(url.searchParams.get("response-content-disposition")).toBe(disposition);
    expect(url.searchParams.get("response-cache-control")).toBe("private, max-age=300");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(disposition).toBe(
      `attachment; filename="Bericht _ber _rger.pdf"; filename*=UTF-8''Bericht%20%C3%BCber%20%C3%84rger.pdf`,
    );
  });
});

describe("freshCredentials", () => {
  test("fetches again only when the cached credentials would end inside a signature's life plus 2 minutes", async () => {
    let now = NOW;
    let fetched = 0;
    const source = async (): Promise<Credentials> => {
      fetched += 1;
      return { ...fake, expiration: new Date(now + 60 * 60_000) };
    };
    const fresh = freshCredentials(source, () => now);
    await fresh.get(300);
    expect(fetched).toBe(1);
    // 52 minutes later, a 5-minute link needs 7 minutes: 8 are left, so the same ones do.
    now += 52 * 60_000;
    await fresh.get(300);
    expect(fetched).toBe(1);
    // A 43-minute form needs 45 minutes: they end sooner, so new ones are fetched.
    await fresh.get(43 * 60);
    expect(fetched).toBe(2);
    // 54 minutes after that, a 5-minute link needs 7 of the 6 minutes left.
    now += 54 * 60_000;
    await fresh.get(300);
    expect(fetched).toBe(3);
  });

  test("two calls at once share one fetch", async () => {
    let fetched = 0;
    const fresh = freshCredentials(async () => {
      fetched += 1;
      return fake;
    });
    await Promise.all([fresh.get(300), fresh.get(600)]);
    expect(fetched).toBe(1);
  });
});

test("filesConfig names the missing settings, never their values", () => {
  expect(filesConfig({ AWS_ROLE_ARN: "arn", FILES_BUCKET: "b" })).toEqual({
    ok: false,
    missing: ["FILES_REGION"],
  });
  expect(
    filesConfig({ AWS_ROLE_ARN: "arn", FILES_BUCKET: "b", FILES_REGION: "us-east-2" }),
  ).toEqual({ ok: true, roleArn: "arn", bucket: "b", region: "us-east-2" });
});
