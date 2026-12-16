/**
 * Claude Code's own sign-in, which makes a subscription login on a machine (a Claude Pro or Max
 * plan). The supervisor runs the same unmodified Claude Code that the runner uses: the binary the
 * Agent SDK installs in each runner folder. Checked with Claude Code 2.1.346 on 2026-12-15:
 *
 * - `claude auth login --claudeai` needs no terminal. With stdin and stdout as pipes it prints the
 *   sign-in URL on a line of its own, then "Paste code here if prompted >", and reads one line of
 *   stdin: the code, `<code>#<state>`. A wrong code exits 1.
 * - `claude auth status` prints JSON and exits 0 when signed in, 1 when not.
 *
 * It must not import the Agent SDK: the supervisor loads it.
 */
import type { HarnessLogin, HarnessLoginStatus } from "../generic/login.ts";

/** Only Anthropic's claude.ai sign-in page is ever passed on to a person. */
const SIGN_IN_URL = /^https:\/\/claude\.ai\/oauth\/authorize\?\S+$/;
const URL_MAX = 4_096;
/** The longest text taken from the status JSON. */
const FIELD_MAX = 300;

export const claudeCodeLogin: HarnessLogin = {
  harness: "claude-code",
  binary: (runnerDir, arch) =>
    `${runnerDir}/node_modules/@anthropic-ai/claude-agent-sdk-linux-${arch === "arm64" ? "arm64" : "x64"}/claude`,
  loginArgs: ["auth", "login", "--claudeai"],
  statusArgs: ["auth", "status"],
  findSignInUrl(stdout) {
    for (const raw of stdout.split("\n")) {
      const line = raw.trim();
      if (line.length <= URL_MAX && SIGN_IN_URL.test(line)) return line;
    }
    return null;
  },
  parseStatus(json) {
    if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
    const status = json as Record<string, unknown>;
    if (typeof status.loggedIn !== "boolean") return null;
    if (typeof status.authMethod !== "string" || status.authMethod.length > FIELD_MAX) return null;
    const result: HarnessLoginStatus = {
      loggedIn: status.loggedIn,
      authMethod: status.authMethod,
      subscriptionType: textOrNull(status.subscriptionType),
      email: textOrNull(status.email),
      loginExpiresAt: textOrNull(status.loginExpiresAt),
    };
    return result;
  },
};

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= FIELD_MAX ? value : null;
}
