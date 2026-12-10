// How the helper starts and stops a tool. Small Node programs stand in for the tools.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { run } from "./run.mjs";

const options = { env: { PATH: process.env.PATH }, cwd: tmpdir(), timeoutMs: 2000, graceMs: 500 };
// Runs forever, but for a test that went wrong: then it ends by itself after 20 s.
const STAYS = "setTimeout(() => {}, 20_000);";

async function node(code) {
  const started = Date.now();
  const result = await run(process.execPath, ["-e", code], options);
  assert.equal(Date.now() - started < 15_000, true, "the time limit ended it");
  return result;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Ends at once, and leaves a process behind that holds its output open. Prints that one's pid.
const leavesAProcess = (detached) => `
  const { spawn } = require("node:child_process");
  const how = { stdio: "inherit", detached: ${detached} };
  const left = spawn(process.execPath, ["-e", "${STAYS}"], how);
  require("node:fs").writeSync(1, String(left.pid));
  process.exit(3);
`;

test("the time limit also ends what a tool left behind", async () => {
  const result = await node(leavesAProcess(false));
  assert.deepEqual([result.code, result.timedOut], [3, true]);
  const left = Number(result.stdout);
  assert.equal(left > 1, true);
  for (let n = 0; n < 100 && alive(left); n += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  assert.equal(alive(left), false);
});

test("a process that left the tool's group cannot hold the helper up", async () => {
  const result = await node(leavesAProcess(true));
  assert.deepEqual([result.code, result.timedOut], [3, true]);
  // It is not the helper's to find, so it still runs.
  const left = Number(result.stdout);
  assert.equal(alive(left), true);
  process.kill(left, "SIGKILL");
});

test("a tool that does not listen to SIGTERM is killed", async () => {
  const result = await node(`process.on("SIGTERM", () => {}); ${STAYS}`);
  assert.deepEqual([result.code, result.signal, result.timedOut], [null, "SIGKILL", true]);
});

test("a tool that cannot be started is an answer, never an error", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "factory-run-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const loop = join(base, "loop");
  symlinkSync(loop, loop);
  const notStarted = { code: null, signal: null, timedOut: false, stdout: "", stderr: "" };
  // Node emits "error" for the first, and throws for the second.
  for (const file of [join(base, "missing"), loop]) {
    assert.deepEqual(await run(file, [], options), notStarted, file);
  }
});
