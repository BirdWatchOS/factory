import { describe, expect, it } from "vitest";

import {
  TEXT_MAX,
  TEXT_RULE,
  TITLE_MAX,
  isCrossSite,
  matchRoute,
  messageText,
  parseAfter,
  parseCreateBody,
  sessionHost,
  sessionTitle,
} from "./chat-request";

const SID = "0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f";
const MID = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

describe("matchRoute", () => {
  it("matches the four endpoints", () => {
    expect(matchRoute("POST", "/api/chat/sessions")).toEqual({ kind: "create" });
    expect(matchRoute("POST", `/api/chat/sessions/${SID}/messages`)).toEqual({
      kind: "send",
      sessionId: SID,
    });
    expect(matchRoute("POST", `/api/chat/sessions/${SID}/stop`)).toEqual({
      kind: "stop",
      sessionId: SID,
    });
    expect(matchRoute("GET", `/api/chat/sessions/${SID}/events`)).toEqual({
      kind: "events",
      sessionId: SID,
    });
  });

  it("allows a trailing slash", () => {
    expect(matchRoute("POST", "/api/chat/sessions/")).toEqual({ kind: "create" });
  });

  it("rejects other methods, paths and session IDs", () => {
    expect(matchRoute("GET", "/api/chat/sessions")).toBeNull();
    expect(matchRoute("GET", `/api/chat/sessions/${SID}/messages`)).toBeNull();
    expect(matchRoute("POST", `/api/chat/sessions/${SID}/events`)).toBeNull();
    expect(matchRoute("POST", `/api/chat/sessions/${SID}`)).toBeNull();
    expect(matchRoute("POST", `/api/chat/sessions/${SID}/stop/now`)).toBeNull();
    expect(matchRoute("POST", `/api/chat/sessions/${SID.toUpperCase()}/stop`)).toBeNull();
    expect(matchRoute("POST", "/api/chat/sessions/not-a-uuid/stop")).toBeNull();
    expect(matchRoute("POST", "/api/chat/other")).toBeNull();
  });
});

describe("messageText", () => {
  it("trims the text", () => {
    expect(messageText({ text: "  fix the bug \n" })).toBe("fix the bug");
  });

  it("accepts up to TEXT_MAX characters", () => {
    expect(messageText({ text: "a".repeat(TEXT_MAX) })).toHaveLength(TEXT_MAX);
    expect(messageText({ text: "a".repeat(TEXT_MAX + 1) })).toBeNull();
  });

  it("rejects a missing, empty or non-string text", () => {
    expect(messageText({ text: "   " })).toBeNull();
    expect(messageText({ text: 42 })).toBeNull();
    expect(messageText({})).toBeNull();
    expect(messageText(null)).toBeNull();
    expect(messageText("hello")).toBeNull();
  });
});

describe("parseCreateBody", () => {
  it("defaults to a sandbox, the harness's default model and the API key", () => {
    expect(parseCreateBody({ text: "  fix the bug " })).toEqual({
      text: "fix the bug",
      host: { kind: "sandbox" },
      model: null,
      authMethod: "api_key",
    });
    expect(parseCreateBody({ text: "hi", host: null, model: null, authMethod: null })).toEqual({
      text: "hi",
      host: { kind: "sandbox" },
      model: null,
      authMethod: "api_key",
    });
  });

  it("follows messageText's rules for the text", () => {
    expect(parseCreateBody({ text: "   " })).toEqual({ error: TEXT_RULE });
    expect(parseCreateBody({ text: "a".repeat(TEXT_MAX + 1) })).toEqual({ error: TEXT_RULE });
    expect(parseCreateBody({})).toEqual({ error: TEXT_RULE });
    expect(parseCreateBody(undefined)).toEqual({ error: TEXT_RULE });
    expect(parseCreateBody("hello")).toEqual({ error: TEXT_RULE });
  });

  it("reads a sandbox or a machine host", () => {
    expect(parseCreateBody({ text: "hi", host: { kind: "sandbox" } })).toMatchObject({
      host: { kind: "sandbox" },
    });
    expect(
      parseCreateBody({ text: "hi", host: { kind: "machine", machineId: MID } }),
    ).toMatchObject({ host: { kind: "machine", machineId: MID }, authMethod: "api_key" });
  });

  it("refuses another host or a machine without a lowercase UUID", () => {
    const hostError = { error: "The host is a sandbox or a machine." };
    expect(parseCreateBody({ text: "hi", host: { kind: "vps" } })).toEqual(hostError);
    expect(parseCreateBody({ text: "hi", host: "machine" })).toEqual(hostError);
    expect(parseCreateBody({ text: "hi", host: {} })).toEqual(hostError);
    const idError = { error: "That is not a machine ID." };
    expect(parseCreateBody({ text: "hi", host: { kind: "machine" } })).toEqual(idError);
    expect(
      parseCreateBody({ text: "hi", host: { kind: "machine", machineId: MID.toUpperCase() } }),
    ).toEqual(idError);
    expect(parseCreateBody({ text: "hi", host: { kind: "machine", machineId: "m-1" } })).toEqual(
      idError,
    );
  });

  it("takes Claude Code's models only", () => {
    expect(parseCreateBody({ text: "hi", model: "opus" })).toMatchObject({ model: "opus" });
    expect(parseCreateBody({ text: "hi", model: "sonnet" })).toMatchObject({
      model: "sonnet",
    });
    const modelError = { error: "Pick a model Claude Code offers: opus or sonnet." };
    expect(parseCreateBody({ text: "hi", model: "gpt-5" })).toEqual(modelError);
    expect(parseCreateBody({ text: "hi", model: "" })).toEqual(modelError);
    expect(parseCreateBody({ text: "hi", model: 4 })).toEqual(modelError);
  });

  it("refuses an unknown auth method", () => {
    expect(parseCreateBody({ text: "hi", authMethod: "oauth" })).toEqual({
      error: 'The auth method is "api_key" or "subscription".',
    });
  });

  it("allows a subscription only on a machine", () => {
    const machine = { kind: "machine", machineId: MID };
    expect(parseCreateBody({ text: "hi", host: machine, authMethod: "subscription" })).toEqual({
      text: "hi",
      host: machine,
      model: null,
      authMethod: "subscription",
    });
    const sandboxError = { error: "A chat on a sandbox uses the API key auth method." };
    expect(parseCreateBody({ text: "hi", authMethod: "subscription" })).toEqual(sandboxError);
    expect(
      parseCreateBody({ text: "hi", host: { kind: "sandbox" }, authMethod: "subscription" }),
    ).toEqual(sandboxError);
  });
});

describe("sessionHost", () => {
  it("names a session record's host", () => {
    expect(sessionHost({ host: "sandbox", machineId: null })).toEqual({ kind: "sandbox" });
    expect(sessionHost({ host: "machine", machineId: MID })).toEqual({
      kind: "machine",
      machineId: MID,
    });
  });

  it("throws for a machine session without a machine", () => {
    expect(() => sessionHost({ host: "machine", machineId: null })).toThrow();
  });
});

describe("parseAfter", () => {
  it("reads a whole number, 0 when absent", () => {
    expect(parseAfter(null)).toBe(0);
    expect(parseAfter("")).toBe(0);
    expect(parseAfter("0")).toBe(0);
    expect(parseAfter("42")).toBe(42);
  });

  it("rejects anything else", () => {
    expect(parseAfter("-1")).toBeNull();
    expect(parseAfter("1.5")).toBeNull();
    expect(parseAfter("abc")).toBeNull();
    expect(parseAfter("1e3")).toBeNull();
    expect(parseAfter("9".repeat(16))).toBeNull();
  });
});

describe("sessionTitle", () => {
  it("takes the first line", () => {
    expect(sessionTitle("Fix the login bug\nIt fails on Safari.")).toBe("Fix the login bug");
    expect(sessionTitle("  Windows line\r\nsecond")).toBe("Windows line");
  });

  it("cuts a long line to TITLE_MAX characters", () => {
    const title = sessionTitle(`${"é".repeat(TITLE_MAX)}tail`);
    expect(Array.from(title)).toHaveLength(TITLE_MAX);
    expect(sessionTitle(`${"a".repeat(TITLE_MAX - 1)} b`)).toBe("a".repeat(TITLE_MAX - 1));
  });
});

describe("isCrossSite", () => {
  it("allows same-origin requests and clients that send no Sec-Fetch-Site", () => {
    expect(isCrossSite(new Headers({ "sec-fetch-site": "same-origin" }))).toBe(false);
    expect(isCrossSite(new Headers({ "sec-fetch-site": "none" }))).toBe(false);
    expect(isCrossSite(new Headers())).toBe(false);
  });

  it("refuses requests another site started", () => {
    expect(isCrossSite(new Headers({ "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(isCrossSite(new Headers({ "sec-fetch-site": "same-site" }))).toBe(true);
  });
});
