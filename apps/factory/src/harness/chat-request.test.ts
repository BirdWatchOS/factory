import { describe, expect, it } from "vitest";

import {
  TEXT_MAX,
  TITLE_MAX,
  isCrossSite,
  matchRoute,
  messageText,
  parseAfter,
  sessionTitle,
} from "./chat-request";

const SID = "0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f";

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
