#!/usr/bin/env node
// Stub for codex. It prints what codex 0.175.0 printed on a real code server: colour escape
// codes on stdout, though NO_COLOR is set.
import {
  endButLeaveAProcess,
  givesUp,
  record,
  scenario,
  setSignedIn,
  signedIn,
  stayAlive,
  waitFor,
} from "./lib.mjs";
import { CODEX_CODE } from "./secrets.mjs";

const line = process.argv.slice(2).join(" ");
const asked = scenario("codex");
record("codex");

const GREY = "\u001b[90m";
const BLUE = "\u001b[94m";
const RESET = "\u001b[0m";

if (line === "login --device-auth") {
  // OpenAI did not answer the request for a code. Codex asks once.
  if (givesUp("codex", asked.exitEarly)) {
    process.stderr.write(
      "Error logging in: error sending request for url (https://auth.openai.com/api/accounts/deviceauth/usercode)\n",
    );
    process.exit(1);
  }
  if (!asked.silent) {
    process.stdout.write(
      `\nWelcome to Codex [v${GREY}0.175.0${RESET}]\n${GREY}OpenAI's command-line coding agent${RESET}\n\n` +
        "Follow these steps to sign in with ChatGPT using device code authorization:\n\n" +
        "1. Open this link in your browser and sign in to your account\n" +
        `   ${BLUE}${asked.link ?? "https://auth.openai.com/codex/device"}${RESET}\n\n` +
        `2. Enter this one-time code ${GREY}(expires in 15 minutes)${RESET}\n` +
        `   ${BLUE}${asked.code ?? CODEX_CODE}${RESET}\n\n` +
        `${GREY}Continue only if you started this login in Codex. If a website or another person gave you this code, cancel.${RESET}\n\n`,
    );
  }
  if (asked.leavesAProcess) endButLeaveAProcess(0);
  waitFor("finish-codex", () => {
    setSignedIn("codex", true);
    process.stdout.write("Successfully logged in\n");
    if (!asked.stays) process.exit(0);
  });
  stayAlive();
} else if (line === "login status") {
  if (asked.statusHangs) {
    stayAlive();
  } else if (!signedIn("codex")) {
    process.stderr.write("Not logged in\n");
    process.exit(1);
  } else {
    process.stdout.write("Logged in using ChatGPT\n");
  }
} else if (line === "logout") {
  if (!signedIn("codex")) process.stderr.write("Not logged in\n");
  else if (!asked.logoutKeeps) setSignedIn("codex", false);
} else {
  process.stderr.write("stub codex: arguments the helper should never send\n");
  process.exit(64);
}
