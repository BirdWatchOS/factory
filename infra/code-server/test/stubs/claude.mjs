#!/usr/bin/env node
// Stub for claude. It prints what Claude Code 2.1.337 printed on a real code server, on plain
// pipes: no pseudo-terminal.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { record, scenario, setSignedIn, signedIn, stayAlive, stubDir } from "./lib.mjs";
import { CLAUDE_GOOD_CODE, CLAUDE_LINK } from "./secrets.mjs";

const line = process.argv.slice(2).join(" ");
const asked = scenario("claude");
record("claude");

if (line === "auth login --claudeai") {
  const link = asked.link ?? CLAUDE_LINK;
  const rest = () => process.stdout.write(`${link.slice(40)}\nPaste code here if prompted > `);
  if (!asked.silent) {
    process.stdout.write("Opening browser to sign in…\n");
    // The link can arrive in two pieces: the helper must wait for the whole line.
    process.stdout.write(`If the browser didn't open, visit:\n${link.slice(0, 40)}`);
    if (asked.splitLink) setTimeout(rest, 150);
    else rest();
  }
  let typed = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    typed += chunk;
    while (typed.includes("\n")) {
      const code = typed.slice(0, typed.indexOf("\n"));
      typed = typed.slice(typed.indexOf("\n") + 1);
      if (!code.includes("#")) {
        process.stderr.write(
          "That doesn't look like the full code. Copy all of it, including the # in the middle.\n",
        );
      } else if (asked.ignoresCode) {
        // Takes the code and says nothing more. The file tells the test that it has the code.
        writeFileSync(join(stubDir, "claude-has-the-code"), "");
      } else if (code === CLAUDE_GOOD_CODE) {
        setSignedIn("claude", true);
        if (!asked.staysAfterSignIn) process.exit(0);
      } else {
        process.stderr.write("Couldn't log in: That code wasn't accepted. Try signing in again.\n");
        process.exit(1);
      }
    }
  });
  // The end of stdin does not stop the real tool either.
  stayAlive();
} else if (line === "auth status --json") {
  const loggedIn = signedIn("claude");
  const status = {
    loggedIn,
    authMethod: loggedIn ? "claude.ai" : "none",
    apiProvider: "firstParty",
    ...(loggedIn && asked.email !== null ? { email: asked.email ?? "person@example.com" } : {}),
  };
  process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
  process.exit(loggedIn ? 0 : 1);
} else if (line === "auth logout") {
  if (!asked.logoutKeeps) setSignedIn("claude", false);
  process.stdout.write("Successfully logged out from your Anthropic account.\n");
} else {
  process.stderr.write("stub claude: arguments the helper should never send\n");
  process.exit(64);
}
