import assert from "node:assert/strict";
import { test } from "node:test";

import { isInside, projectFolder, sameIgnoringCase } from "./paths.mjs";

const ROOT = "/home/factory/projects";

test("a project's folder is <projects>/<owner>/<repo>", () => {
  assert.equal(projectFolder(ROOT, "octocat", "Hello-World"), `${ROOT}/octocat/Hello-World`);
  assert.equal(projectFolder(`${ROOT}/`, "o", ".github"), `${ROOT}/o/.github`);
  assert.equal(projectFolder(ROOT, "o", "..name"), `${ROOT}/o/..name`);
});

test("a folder that would leave the projects folder is refused", () => {
  assert.equal(projectFolder(ROOT, "..", "x"), null);
  assert.equal(projectFolder(ROOT, "a", ".."), null);
  assert.equal(projectFolder(ROOT, "a", "."), null);
  assert.equal(projectFolder(ROOT, ".", "x"), null);
  assert.equal(projectFolder(ROOT, "a", "../../.ssh"), null);
  assert.equal(projectFolder(ROOT, "a/b", "c"), null);
  assert.equal(projectFolder(ROOT, "a", "b/c"), null);
  assert.equal(projectFolder(ROOT, "/etc", "x"), null);
  assert.equal(projectFolder(ROOT, "a", "/etc/x"), null);
  assert.equal(projectFolder(ROOT, "", "x"), null);
});

test("inside means below, by the paths' text", () => {
  assert.equal(isInside(ROOT, `${ROOT}/a`), true);
  assert.equal(isInside(ROOT, `${ROOT}/a/b/c`), true);
  assert.equal(isInside(ROOT, `${ROOT}/..a`), true);
  assert.equal(isInside(ROOT, ROOT), false);
  assert.equal(isInside(ROOT, `${ROOT}/`), false);
  assert.equal(isInside(ROOT, "/home/factory"), false);
  assert.equal(isInside(ROOT, "/home/factory/projects-2/a"), false);
  assert.equal(isInside(ROOT, `${ROOT}/a/../../.ssh`), false);
  assert.equal(isInside("/home/factory/.t3", "/home/factory/.t3/userdata/x"), true);
});

test("a folder that differs only in letter case is reused", () => {
  const entries = ["Spoon-Knife", "Hello-World", ".tmp"];
  assert.equal(sameIgnoringCase(entries, "Hello-World"), "Hello-World");
  assert.equal(sameIgnoringCase(entries, "hello-world"), "Hello-World");
  assert.equal(sameIgnoringCase(entries, "HELLO-WORLD"), "Hello-World");
  assert.equal(sameIgnoringCase(entries, "Hello"), null);
  assert.equal(sameIgnoringCase([], "x"), null);
  // The same name wins over one in another case; among those, the first by name.
  assert.equal(sameIgnoringCase(["ab", "AB", "Ab"], "Ab"), "Ab");
  assert.equal(sameIgnoringCase(["ab", "AB"], "aB"), "AB");
});
