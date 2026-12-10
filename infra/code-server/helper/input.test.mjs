import assert from "node:assert/strict";
import { test } from "node:test";

import { isClaudeCode, jsonObject, pairLabel, parseRepo } from "./input.mjs";

test("a repo is owner/name", () => {
  assert.deepEqual(parseRepo("octocat/Hello-World"), {
    owner: "octocat",
    name: "Hello-World",
    repo: "octocat/Hello-World",
  });
  assert.equal(parseRepo("a/b").repo, "a/b");
  assert.equal(parseRepo("git/git").repo, "git/git");
  assert.equal(parseRepo("BirdWatchOS/factory").repo, "BirdWatchOS/factory");
  assert.equal(parseRepo("o/.github").repo, "o/.github");
  assert.equal(parseRepo("o/-name_1.x").repo, "o/-name_1.x");
  assert.equal(parseRepo(`${"a".repeat(39)}/${"b".repeat(100)}`).name.length, 100);
});

test("a trailing .git is cut off", () => {
  assert.equal(parseRepo("octocat/Hello-World.git").repo, "octocat/Hello-World");
  assert.equal(parseRepo("o/x.git.git").repo, "o/x.git");
});

test("what is not a repo", () => {
  const bad = [
    "../x",
    "--help/x",
    "a/..",
    "a/.",
    "a/...",
    "a/.git",
    "-a/x",
    "a/b/c",
    "a/b c",
    "a b/c",
    "a/",
    "/b",
    "a",
    "",
    "a//b",
    "a/b/",
    "a\\b/c",
    "a/b\n",
    "a/b\u0000",
    "a_b/c",
    "a.b/c",
    "a/b?c",
    "a/b#c",
    "a/b;rm",
    "a/$(id)",
    "https://github.com/a/b",
    "ä/b",
    "a/ä",
    `${"a".repeat(40)}/b`,
    `a/${"b".repeat(101)}`,
    7,
    null,
    undefined,
    ["a/b"],
    { repo: "a/b" },
  ];
  for (const value of bad) assert.equal(parseRepo(value), null, JSON.stringify(value));
});

test("a Claude code: one line, no spaces, with a # inside", () => {
  assert.equal(isClaudeCode("abc#def"), true);
  assert.equal(isClaudeCode("a_B-9.~/+=#x%y"), true);
  assert.equal(isClaudeCode(`${"a".repeat(1000)}#${"b".repeat(23)}`), true);
  const bad = [
    "abcdef",
    "#abc",
    "abc#",
    "#",
    "",
    "ab c#def",
    "abc#de f",
    "abc#def\n",
    "abc\n#def",
    "abc#d\tef",
    "abc#déf",
    "abc#\u0000",
    `${"a".repeat(1000)}#${"b".repeat(24)}`,
    7,
    null,
    undefined,
    ["a#b"],
  ];
  for (const value of bad) assert.equal(isClaudeCode(value), false, JSON.stringify(value));
});

test("a request body is a JSON object, or empty", () => {
  assert.deepEqual(jsonObject(""), {});
  assert.deepEqual(jsonObject("  \n"), {});
  assert.deepEqual(jsonObject("{}"), {});
  assert.deepEqual(jsonObject('{"repo":"a/b","more":1}'), { repo: "a/b", more: 1 });
  for (const body of ["[]", "null", '"text"', "7", "true", "{", "{repo}", "not json"]) {
    assert.equal(jsonObject(body), null, body);
  }
});

test("the pairing label, as POST /__factory/pair has always read it", () => {
  assert.deepEqual(pairLabel(""), { label: "Factory" });
  assert.deepEqual(pairLabel("{}"), { label: "Factory" });
  assert.deepEqual(pairLabel('{"label":null}'), { label: "Factory" });
  assert.deepEqual(pairLabel('{"label":"   "}'), { label: "Factory" });
  assert.deepEqual(pairLabel('{"label":"Factory (@toan)"}'), { label: "Factory (@toan)" });
  assert.deepEqual(pairLabel('{"label":" a\\nb\\u0007 "}'), { label: "ab" });
  assert.equal(pairLabel(JSON.stringify({ label: "x".repeat(100) })).label.length, 64);
  assert.deepEqual(pairLabel('{"label":7}'), { error: "label must be a string" });
  assert.deepEqual(pairLabel("{"), { error: "invalid JSON" });
});
