#!/usr/bin/env node
// Stub for /usr/bin/git: "clone" and "config --global" only. What a clone does depends on how
// the repo's name starts, and its error texts are git 2.43's.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readJson, writeJson } from "./files.mjs";
import { endButLeaveAProcess, record, stayAlive, stubDir, waitFor } from "./lib.mjs";
import { GIT_PASSWORD, GIT_TOKEN } from "./secrets.mjs";

const args = process.argv.slice(2);
record("git");

function fail(text) {
  process.stderr.write(text);
  process.exit(128);
}

function finishClone(dir) {
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "# stub\n");
  process.stderr.write(
    "remote: Enumerating objects: 3, done.\n" +
      "Receiving objects:  33% (1/3)\rReceiving objects: 100% (3/3), done.\n",
  );
  process.exit(0);
}

const configFile = join(stubDir, "gitconfig.json");
const config = readJson(configFile, {});

if (args.length === 5 && args[0] === "clone" && args[1] === "--progress" && args[2] === "--") {
  const [, , , address, dir] = args;
  const name = /^https:\/\/github\.com\/[^/]+\/([^/]+)\.git$/.exec(address)?.[1];
  if (name === undefined) fail("stub git: an address the helper should never send\n");
  if (process.env.GIT_TERMINAL_PROMPT !== "0") fail("stub git: GIT_TERMINAL_PROMPT is not 0\n");
  process.stderr.write(`Cloning into '${dir}'...\n`);
  if (name.startsWith("missing")) {
    fail("fatal: could not read Username for 'https://github.com': terminal prompts disabled\n");
  } else if (name.startsWith("nohost")) {
    fail(`fatal: unable to access '${address}/': Could not resolve host: github.com\n`);
  } else if (name.startsWith("full")) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "half-a-pack"), "partial");
    fail(
      "error: file write error: No space left on device\nfatal: unpack-objects failed\n" +
        "fatal: index-pack failed\n",
    );
  } else if (name.startsWith("odd")) {
    fail(
      "fatal: early EOF\n" +
        `fatal: the remote https://someone:${GIT_PASSWORD}@example.com/x hung up, token ${GIT_TOKEN}\n`,
    );
  } else if (name.startsWith("slow")) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "half-a-pack"), "partial");
    process.stderr.write("Receiving objects:  10% (1/10)\r");
    // Runs until the test lets it finish, or the helper stops it.
    waitFor(`release-${name}`, () => finishClone(dir));
    stayAlive();
  } else if (name.startsWith("leftover")) {
    endButLeaveAProcess(128);
  } else {
    finishClone(dir);
  }
} else if (args.length === 4 && args.slice(0, 3).join(" ") === "config --global --get") {
  if (config[args[3]] === undefined) process.exit(1);
  process.stdout.write(`${config[args[3]]}\n`);
} else if (args.length === 4 && args.slice(0, 3).join(" ") === "config --global --unset") {
  if (config[args[3]] === undefined) process.exit(5);
  const { [args[3]]: _, ...rest } = config;
  writeJson(configFile, rest);
} else if (args.length === 5 && args.slice(0, 3).join(" ") === "config --global --") {
  writeJson(configFile, { ...config, [args[3]]: args[4] });
} else {
  fail("stub git: arguments the helper should never send\n");
}
