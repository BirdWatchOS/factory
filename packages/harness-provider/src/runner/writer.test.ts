import { describe, expect, it } from "vitest";
import { APPEND_SCRIPT } from "../generic/keys.ts";
import type { HarnessEventBody } from "../generic/types.ts";
import type { RedisArg, RedisClient } from "./redis.ts";
import { createEventWriter, eventJson, redact, withRetry } from "./writer.ts";

const SID = "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f";
const AT = new Date("2026-12-14T00:00:00.000Z");
const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

const notice = (code: string): HarnessEventBody => ({
  type: "notice",
  level: "info",
  code,
  message: code,
});

/** A fake Redis that records EVAL calls and fails the first `failures` of them. */
function fakeRedis(failures = 0) {
  const calls: RedisArg[][] = [];
  let failed = 0;
  const redis: RedisClient = {
    async command(args) {
      if (failed < failures) {
        failed += 1;
        throw new Error("Redis request failed (TimeoutError)");
      }
      calls.push([...args]);
      return calls.length;
    },
    async pipeline() {
      return [];
    },
  };
  const written = () =>
    calls.flatMap((args) => args.slice(4).map((json) => JSON.parse(String(json)).code));
  return { redis, calls, written };
}

describe("createEventWriter", () => {
  it("writes stamped events in order with APPEND_SCRIPT", async () => {
    const { redis, calls, written } = fakeRedis();
    const writer = createEventWriter({ redis, sessionId: SID, log: () => {}, now: () => AT });
    writer.append(notice("a"));
    writer.append(notice("b"));
    writer.append(notice("c"));
    await writer.flush();
    expect(written()).toEqual(["a", "b", "c"]);
    expect(calls[0]?.slice(0, 4)).toEqual(["EVAL", APPEND_SCRIPT, 1, `chat:{${SID}}:events`]);
    expect(JSON.parse(String(calls[0]?.[4]))).toEqual({
      v: 1,
      at: AT.toISOString(),
      sessionId: SID,
      type: "notice",
      level: "info",
      code: "a",
      message: "a",
    });
  });

  it("tries a failed write again and keeps the order", async () => {
    const { redis, written } = fakeRedis(2);
    const lines: string[] = [];
    const writer = createEventWriter({
      redis,
      sessionId: SID,
      log: (line) => lines.push(line),
      retryDelaysMs: [0, 0, 0],
    });
    writer.append(notice("a"));
    writer.append(notice("b"));
    await writer.flush();
    expect(written()).toEqual(["a", "b"]);
    expect(lines).toHaveLength(2);
  });

  it("redacts secrets from the events it writes", async () => {
    const { redis, calls } = fakeRedis();
    const writer = createEventWriter({ redis, sessionId: SID, log: () => {}, secrets: [KEY] });
    writer.append({ type: "notice", level: "info", code: "env", message: `key ${KEY}` });
    await writer.flush();
    expect(String(calls[0]?.[4])).not.toContain(KEY);
    expect(JSON.parse(String(calls[0]?.[4])).message).toBe("key [redacted]");
  });

  it("logs a batch it could not write and goes on with the next", async () => {
    const { redis, written } = fakeRedis(4);
    const lines: string[] = [];
    const writer = createEventWriter({
      redis,
      sessionId: SID,
      log: (line) => lines.push(line),
      retryDelaysMs: [0, 0, 0],
    });
    writer.append(notice("lost"));
    await writer.flush();
    writer.append(notice("kept"));
    await writer.flush();
    expect(written()).toEqual(["kept"]);
    expect(lines.at(-1)).toMatch(/^lost 1 event\(s\) after 4 tries/);
  });
});

describe("redact", () => {
  it("replaces every copy of each secret", () => {
    expect(redact(`a ${KEY} b ${KEY}`, [KEY])).toBe("a [redacted] b [redacted]");
  });

  it("replaces the start of a secret that a preview cut off", () => {
    expect(redact(`ANTHROPIC_API_KEY=${KEY.slice(0, 20)}`, [KEY])).toBe(
      "ANTHROPIC_API_KEY=[redacted]",
    );
    expect(redact("ends with sk-ant", [KEY])).toBe("ends with sk-ant");
  });

  it("replaces a longer secret before one it contains", () => {
    const host = "example-12345.upstash.io";
    expect(redact(`at https://${host} and ${host}`, [host, `https://${host}`])).toBe(
      "at [redacted] and [redacted]",
    );
  });
});

describe("eventJson", () => {
  it("redacts secrets in every string of the event and stays valid JSON", () => {
    const token = 'tok"en\\with/escapes+=';
    const body: HarnessEventBody = {
      type: "item.completed",
      turnId: "t",
      item: {
        id: "i",
        kind: "tool",
        tool: "command",
        name: "Bash",
        input: { text: `echo ${token}`, truncated: false },
        status: "done",
        output: { text: `KEY=${KEY}\nTOKEN=${token}`, truncated: false },
      },
    };
    const json = eventJson(SID, body, AT, [KEY, token]);
    expect(json).not.toContain(KEY);
    expect(json).not.toContain(JSON.stringify(token).slice(1, -1));
    const parsed = JSON.parse(json);
    expect(parsed.item.input.text).toBe("echo [redacted]");
    expect(parsed.item.output.text).toBe("KEY=[redacted]\nTOKEN=[redacted]");
    expect(parsed.sessionId).toBe(SID);
  });
});

describe("withRetry", () => {
  it("throws the last error once the delays run out", async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls += 1;
        throw new Error(`fail ${calls}`);
      }, [0, 0]),
    ).rejects.toThrow("fail 3");
    expect(calls).toBe(3);
  });
});
