// Shared by the stub tools. The helper gives its tools a clean environment, so a stub finds its
// instructions through HOME: the test writes them to $HOME/.stub/, and reads what the stubs did
// from there.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readJson, writeJson } from "./files.mjs";

export const stubDir = join(process.env.HOME, ".stub");
mkdirSync(stubDir, { recursive: true });

/** What the test asked this tool to do: $HOME/.stub/scenario.json, under the tool's name. */
export function scenario(tool) {
  return readJson(join(stubDir, "scenario.json"), {})[tool] ?? {};
}

/** Whether the tool is signed in: $HOME/.stub/signed-in-<tool>.json. gh has a list of accounts. */
export function signedIn(tool) {
  return readJson(join(stubDir, `signed-in-${tool}.json`), false);
}

export function setSignedIn(tool, value) {
  writeJson(join(stubDir, `signed-in-${tool}.json`), value);
}

/** One line in $HOME/.stub/calls.log for each run: the arguments, the environment, the pid. */
export function record(tool) {
  const call = { tool, args: process.argv.slice(2), env: { ...process.env }, pid: process.pid };
  appendFileSync(join(stubDir, "calls.log"), `${JSON.stringify(call)}\n`);
}

/**
 * Whether this start gives up, as the scenario's exitEarly says: true for every start with these
 * arguments, a number for the first so many. Call it after record().
 */
export function givesUp(tool, exitEarly) {
  if (typeof exitEarly !== "number") return exitEarly === true;
  const mine = JSON.stringify(process.argv.slice(2));
  const starts = readFileSync(join(stubDir, "calls.log"), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line))
    .filter((call) => call.tool === tool && JSON.stringify(call.args) === mine);
  return starts.length <= exitEarly;
}

/** Runs then() once the test has made the file $HOME/.stub/<name>. Keeps the process alive. */
export function waitFor(name, then) {
  const poll = setInterval(() => {
    if (!existsSync(join(stubDir, name))) return;
    clearInterval(poll);
    then();
  }, 20);
}

/** Leaves a process behind that holds this one's output open, and ends this one. */
export function endButLeaveAProcess(code) {
  spawn(process.execPath, [join(import.meta.dirname, "leftover.mjs")], { stdio: "inherit" });
  process.exit(code);
}

/** Keeps the process running, as the real sign-in tools do until they are stopped. */
export function stayAlive() {
  setInterval(() => {}, 1000);
}

// A stub never outlives its test by long, even when the helper was killed without warning.
setTimeout(() => process.exit(99), 60_000).unref();
