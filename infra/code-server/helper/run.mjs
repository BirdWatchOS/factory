// Starts the tools on a code server: gh, git, codex, claude and T3's command-line tool. Always
// with an argument list, never through a shell, so no text can turn into a command. Nothing here
// logs or throws what a tool printed, or its command line: both can hold secrets.
import { spawn } from "node:child_process";

const running = new Set();
let ending = false;

/** True once the helper itself is ending: what stops now was stopped, it did not fail. */
export function closing() {
  return ending;
}

// The tool's whole process group: a tool may start processes of its own.
function signal(child, name) {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, name);
  } catch {
    // The group is gone already.
  }
}

/**
 * Asks a tool to stop (SIGTERM), and kills it when it is still there after graceMs. The tool's own
 * process may have ended already: "close" waits for every process that still holds its output.
 */
export function stop(child, graceMs) {
  if (!running.has(child)) return;
  signal(child, "SIGTERM");
  const timer = setTimeout(() => {
    signal(child, "SIGKILL");
    // A process that left the group is not killed. Without its pipes, "close" still comes.
    for (const pipe of child.stdio) pipe?.destroy();
  }, graceMs);
  child.once("close", () => clearTimeout(timer));
}

/**
 * Starts a tool in its own process group, with exactly the environment given. The caller reads
 * its pipes. "close" tells when it has ended; a tool that could not start emits "error".
 */
export function start(
  file,
  args,
  { env, cwd, stdin = "ignore", stdout = "pipe", stderr = "pipe" },
) {
  const child = spawn(file, args, { env, cwd, stdio: [stdin, stdout, stderr], detached: true });
  running.add(child);
  const forget = () => running.delete(child);
  child.once("close", forget);
  child.once("error", forget);
  return child;
}

// Keeps the first maxBytes of a pipe, or the last when tail is set (git's error is its last line).
function collect(stream, maxBytes, tail) {
  if (!stream) return () => "";
  const chunks = [];
  let size = 0;
  stream.on("data", (chunk) => {
    if (!tail && size >= maxBytes) return;
    chunks.push(chunk);
    size += chunk.length;
    if (!tail) return;
    // Only the end is kept: whole chunks go from the front while the rest still fills maxBytes.
    while (size - chunks[0].length >= maxBytes) size -= chunks.shift().length;
  });
  return () => {
    const all = Buffer.concat(chunks);
    const kept = tail
      ? all.subarray(Math.max(0, all.length - maxBytes))
      : all.subarray(0, maxBytes);
    return kept.toString("utf8");
  };
}

// What run() resolves with for a tool that did not start.
const NOT_STARTED = { code: null, signal: null, timedOut: false, stdout: "", stderr: "" };

/**
 * Runs a tool to its end and resolves {code, signal, timedOut, stdout, stderr}. It never rejects:
 * code is null when the tool could not start, was stopped at timeoutMs (timedOut), or died from
 * a signal (signal). A pipe set to "ignore" is never read, which is how a token that a tool
 * prints stays out of the helper.
 */
export function run(
  file,
  args,
  { env, cwd, timeoutMs, graceMs, stdout = "pipe", stderr = "pipe", maxBytes = 1 << 20, tail },
) {
  // The helper is ending: nothing new is started, so nothing is left behind.
  if (ending) return Promise.resolve(NOT_STARTED);
  return new Promise((resolve) => {
    let child;
    try {
      child = start(file, args, { env, cwd, stdout, stderr });
    } catch {
      // Node throws for some of these, such as no memory, and emits "error" for the others.
      resolve(NOT_STARTED);
      return;
    }
    const out = collect(child.stdout, maxBytes, tail);
    const err = collect(child.stderr, maxBytes, tail);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child, graceMs);
    }, timeoutMs);
    let ended = false;
    const end = (code, signal) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      resolve({ code, signal, timedOut, stdout: out(), stderr: err() });
    };
    child.once("error", () => end(null, null));
    child.once("close", end);
  });
}

/** Stops every tool that is still running, and resolves when they are gone (or after graceMs). */
export function stopAll(graceMs) {
  ending = true;
  for (const child of running) stop(child, graceMs);
  return new Promise((resolve) => {
    const started = Date.now();
    const poll = setInterval(() => {
      if (running.size > 0 && Date.now() - started < graceMs + 500) return;
      clearInterval(poll);
      resolve();
    }, 20);
  });
}
