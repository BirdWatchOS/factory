import { describe, expect, it } from "vitest";
import { ConfigError, parseBootstrap } from "./config.ts";

const secret = Buffer.alloc(32, 7).toString("base64url");
const good = {
  machineId: "11111111-1111-4111-8111-111111111111",
  kv: 2,
  machineSecret: secret,
  redisUrl: "https://example.upstash.io",
  redisToken: "AbC123=",
  idleStop: true,
};

describe("parseBootstrap", () => {
  it("reads the bootstrap", () => {
    const config = parseBootstrap(JSON.stringify(good));
    expect(config).toEqual({ ...good, machineSecret: Buffer.alloc(32, 7) });
  });

  it("refuses bad fields with messages that hold no values", () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ machineId: "11111111-1111-4111-8111-11111111111A" }, /machineId/],
      [{ kv: 0 }, /kv/],
      [{ machineSecret: Buffer.alloc(16).toString("base64url") }, /32 bytes/],
      [{ machineSecret: "not base64!" }, /machineSecret/],
      [{ redisUrl: "http://example.upstash.io" }, /redisUrl/],
      [{ redisToken: "secret token" }, /redisToken/],
      [{ idleStop: "yes" }, /idleStop/],
    ];
    for (const [change, message] of cases) {
      const text = JSON.stringify({ ...good, ...change });
      expect(() => parseBootstrap(text)).toThrow(ConfigError);
      expect(() => parseBootstrap(text)).toThrow(message);
      try {
        parseBootstrap(text);
      } catch (error) {
        const shown = (error as Error).message;
        for (const value of [secret, "secret token", "example.upstash.io", "AbC123="]) {
          expect(shown).not.toContain(value);
        }
      }
    }
    expect(() => parseBootstrap("{")).toThrow(/not valid JSON/);
    expect(() => parseBootstrap("[]")).toThrow(/JSON object/);
  });
});
