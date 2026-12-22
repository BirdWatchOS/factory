import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { describe, expect, it } from "vitest";

import {
  actorParts,
  errorCode,
  errorDetails,
  errorReference,
  errorText,
  previewOf,
  rootKind,
  splitBrief,
  titleOf,
} from "~/lib/board";

describe("splitBrief", () => {
  it.each([
    ["Title\n\nBody", "Title", "Body"],
    ["Title\nsecond line", "Title", "second line"],
    ["Title\nsecond line\n\nBody", "Title", "second line\n\nBody"],
    ["Title\nsecond line\n# Heading", "Title", "second line\n# Heading"],
    ["Title\n```js\ncode\n```", "Title", "```js\ncode\n```"],
    ["# Title\n\nBody", "Title", "Body"],
    ["## Title ##\n\nBody", "Title", "Body"],
    ["Title\n=====\n\nBody", "Title", "Body"],
    ["Title\n-----\n\nBody", "Title", "Body"],
    [
      "\n\n  **Fix** `login` for @[user:jonas]\n\nBody  ",
      "**Fix** `login` for @[user:jonas]",
      "Body",
    ],
    ["", null, ""],
    [" \n\t", null, ""],
  ])("splits %j into its prose title and remaining source", (text, title, description) => {
    expect(splitBrief(text)).toEqual({ title, description });
  });

  it.each([
    "| a | b |\n|---|---|\n| c | d |\n\nBody",
    "```ts\nconst a = 1;\n```\n\nBody",
    "- first\n- second\n\nBody",
    "> quoted\n\nBody",
    "<div>HTML</div>\n\nBody",
    "---\n\nBody",
  ])("keeps a leading non-prose block intact: %j", (text) => {
    expect(splitBrief(`\n${text}\n `)).toEqual({ title: null, description: text });
  });
});

describe("titleOf", () => {
  it.each([
    ["**Fix** the `login` bug", "Fix the login bug"],
    ["# Release notes", "Release notes"],
    ["## Plan ##", "Plan"],
    ["- first item", "first item"],
    ["* starred item", "starred item"],
    ["1. step one", "step one"],
    ["2) step two", "step two"],
    ["> quoted text", "quoted text"],
    ["> - quoted item", "quoted item"],
    ["- [ ] open task", "open task"],
    ["*italic* and _also_ and ~~gone~~", "italic and also and gone"],
    ["keep snake_case and a * b * c", "keep snake_case and a * b * c"],
    ["see [the docs](https://x.test/docs) and ![logo](/logo.png)", "see the docs and logo"],
    ["escaped \\*stars\\* and \\#1", "escaped *stars* and #1"],
    ["`a*b*c` stays", "a*b*c stays"],
    ["<https://x.test> and <b>bold</b>", "https://x.test and bold"],
    ["ask @[user:toan+claude] about #12", "ask @claude about #12"],
    ["#12 is done", "#12 is done"],
    ["\n\n  second line wins", "second line wins"],
    ["```ts\nconst a = 1\n```", "const a = 1"],
    ["---\nafter the rule", "after the rule"],
    ["| a | b |\n|---|---|", "a b"],
    ["", ""],
  ])("%j -> %j", (text, title) => {
    expect(titleOf(text)).toBe(title);
  });
});

describe("previewOf", () => {
  it("joins lines and drops syntax, keeping stored mentions for chips", () => {
    expect(previewOf("**Deploy** done\n\n- ping @[user:toan]\n- see #12")).toBe(
      "Deploy done ping @[user:toan] see #12",
    );
  });

  it("keeps code text and drops fences", () => {
    expect(previewOf("Run this:\n```sh\npnpm test\n```")).toBe("Run this: pnpm test");
  });
});

describe("errors", () => {
  const serverError = new Error("[Request ID: 7f3c2a19b8e4d650] Server Error\n  Called by client");

  it("shows a BoardError's own message", () => {
    const conflict = new BoardError({
      code: "conflict",
      message: "That name is taken.",
      status: 409,
    });
    expect(errorText(conflict)).toBe("That name is taken.");
    expect(errorCode(conflict)).toBe("conflict");
  });

  it("treats the server's internal error as any other failure", () => {
    const internal = new BoardError({
      code: "internal",
      message: "Something went wrong on the board.",
      status: 500,
    });
    expect(errorText(internal)).toBe("Something went wrong. Try again.");
    expect(errorText(internal, "This page could not load.")).toBe("This page could not load.");
    expect(errorCode(internal)).toBeNull();
  });

  it("hides raw server errors behind a plain sentence", () => {
    expect(errorText(serverError)).toBe("Something went wrong. Try again.");
    expect(errorText(new TypeError("Failed to fetch"))).toBe("Something went wrong. Try again.");
    expect(errorText("boom")).toBe("Something went wrong. Try again.");
    expect(errorText(serverError, "This page could not load.")).toBe("This page could not load.");
  });

  it("finds the request ID for support", () => {
    expect(errorReference(serverError)).toBe("7f3c2a19b8e4d650");
    expect(errorReference(new Error("no id here"))).toBeNull();
    expect(errorReference(null)).toBeNull();
  });

  it("keeps the raw message for the details block", () => {
    expect(errorDetails(serverError)).toContain("[Request ID: 7f3c2a19b8e4d650] Server Error");
    expect(errorDetails("text")).toBe("text");
  });
});

describe("rootKind", () => {
  it("takes the server's kind, else reads a task or a channel", () => {
    expect(rootKind({ kind: "direct", task: undefined, channel: "x" })).toBe("direct");
    expect(rootKind({ kind: undefined, task: undefined, channel: null })).toBe("task");
    expect(rootKind({ kind: undefined, task: undefined, channel: "eng" })).toBe("thread");
  });
});

describe("actorParts", () => {
  it("shows a task run's actor as Claude, via its sender", () => {
    expect(actorParts("user:maya+task-run")).toEqual({ name: "Claude", via: "maya" });
    expect(actorParts("user:toan+claude")).toEqual({ name: "claude", via: "toan" });
    expect(actorParts("user:toan")).toEqual({ name: "toan", via: null });
  });
});
