// git's own error texts, as git 2.43 printed them on a code server.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cloneError, lastLine, maskSecrets } from "./git.mjs";

const CLONING = "Cloning into '/home/factory/projects/.tmp/0123456789abcdef0123456789abcdef'...\n";

test("a repo that does not exist, or a private one without a sign-in", () => {
  const stderr = `${CLONING}fatal: could not read Username for 'https://github.com': terminal prompts disabled\n`;
  assert.deepEqual(cloneError(stderr), { error: "not_found_or_private", detail: null });
  assert.equal(
    cloneError(
      `${CLONING}remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found\n`,
    ).error,
    "not_found_or_private",
  );
  assert.equal(
    cloneError(
      `${CLONING}remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/a/b.git/'\n`,
    ).error,
    "not_found_or_private",
  );
});

test("a repo of an organization that wants single sign-on", () => {
  // GitHub knows the person, and refuses: trying again does not help, so this is not "network".
  const stderr =
    `${CLONING}remote: The 'acme' organization has enabled or enforced SAML SSO.\n` +
    "remote: To access this repository, you must re-authorize the OAuth Application 'GitHub CLI'.\n" +
    "fatal: unable to access 'https://github.com/acme/app.git/': The requested URL returned error: 403\n";
  assert.deepEqual(cloneError(stderr), { error: "not_found_or_private", detail: null });
});

test("a full disk", () => {
  const stderr = `${CLONING}error: file write error: No space left on device\nfatal: unpack-objects failed\n`;
  assert.deepEqual(cloneError(stderr), { error: "disk_full", detail: null });
});

test("no network", () => {
  const stderr = `${CLONING}fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com\n`;
  assert.deepEqual(cloneError(stderr), { error: "network", detail: null });
  assert.equal(
    cloneError(
      `${CLONING}fatal: unable to access 'https://github.com/a/b.git/': Failed to connect to github.com port 443\n`,
    ).error,
    "network",
  );
  // GitHub itself in trouble: trying again later helps.
  assert.equal(
    cloneError(
      `${CLONING}fatal: unable to access 'https://github.com/a/b.git/': The requested URL returned error: 503\n`,
    ).error,
    "network",
  );
});

test("anything else is 'failed', with git's last line", () => {
  assert.deepEqual(
    cloneError(`${CLONING}fatal: early EOF\nfatal: fetch-pack: invalid index-pack output\n`),
    {
      error: "failed",
      detail: "fatal: fetch-pack: invalid index-pack output",
    },
  );
  assert.deepEqual(cloneError(""), { error: "failed", detail: null });
  assert.deepEqual(
    cloneError("fatal: destination path 'x' already exists and is not an empty directory.\n"),
    {
      error: "failed",
      detail: "fatal: destination path 'x' already exists and is not an empty directory.",
    },
  );
});

test("git's last line: progress lines end in a carriage return", () => {
  const stderr =
    "remote: Enumerating objects: 3, done.\n" +
    "Receiving objects:  33% (1/3)\rReceiving objects:  66% (2/3)\rfatal: the remote end hung up\n\n";
  assert.equal(lastLine(stderr), "fatal: the remote end hung up");
  assert.equal(lastLine("\n \r\n"), null);
  assert.equal(lastLine(""), null);
});

test("git's last line: one line, no control characters, at most 300 characters", () => {
  assert.equal(lastLine("fatal: \u001b[31mred\u0007\n"), "fatal: [31mred");
  assert.equal(lastLine(`fatal: ${"x".repeat(500)}\n`).length, 300);
});

test("secrets are masked: a login in an address, and GitHub tokens", () => {
  assert.equal(
    maskSecrets("fatal: unable to reach https://someone:hunter2@github.com/a/b.git/"),
    "fatal: unable to reach https://***@github.com/a/b.git/",
  );
  assert.equal(
    maskSecrets("https://x-access-token:ghs_0123456789abcdefghij0123@github.com/a/b"),
    "https://***@github.com/a/b",
  );
  assert.equal(maskSecrets("http://token-only@host/x"), "http://***@host/x");
  for (const token of [
    "ghp_0123456789abcdefghijABCDEFGHIJ012345",
    "gho_0123456789abcdefghijABCDEFGHIJ012345",
    "ghu_0123456789abcdefghijABCDEFGHIJ012345",
    "ghs_0123456789abcdefghijABCDEFGHIJ012345",
    "ghr_0123456789abcdefghijABCDEFGHIJ012345",
    "github_pat_11ABCDEFG0123456789abc_0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWX",
  ]) {
    assert.equal(maskSecrets(`bad token ${token}.`), "bad token ***.", token);
  }
  assert.equal(
    maskSecrets("see https://github.com/a/b and mail a@b.co"),
    "see https://github.com/a/b and mail a@b.co",
  );
});

test("a secret is masked before the line is cut, so no part of it is left", () => {
  const token = "ghp_0123456789abcdefghijABCDEFGHIJ012345";
  const line = lastLine(`fatal: ${"x".repeat(285)} ${token}\n`);
  assert.equal(line.length <= 300, true);
  assert.equal(line.includes("ghp_"), false);
  assert.equal(
    cloneError(`fatal: could not push to https://u:${token}@example.com/x\n`).detail,
    "fatal: could not push to https://***@example.com/x",
  );
});
