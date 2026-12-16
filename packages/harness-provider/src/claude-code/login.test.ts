import { describe, expect, it } from "vitest";
import { claudeCodeLogin } from "./login.ts";

/** The stdout of `claude auth login --claudeai` seen on 2026-12-15, with the URL's query made up. */
const URL = "https://claude.ai/oauth/authorize?z-code=true&client_id=abc&state=xyz";
const STDOUT = `Opening browser to sign in…\nIf the browser didn't open, visit:\n${URL}\nPaste code here if prompted >`;

describe("claudeCodeLogin", () => {
  it("runs the binary the Agent SDK installs for the machine's CPU", () => {
    expect(claudeCodeLogin.binary("/opt/factory/runners/abc", "x64")).toBe(
      "/opt/factory/runners/abc/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude",
    );
    expect(claudeCodeLogin.binary("/r", "arm64")).toBe(
      "/r/node_modules/@anthropic-ai/claude-agent-sdk-linux-arm64/claude",
    );
    expect(claudeCodeLogin.loginArgs).toEqual(["auth", "login", "--claudeai"]);
    expect(claudeCodeLogin.statusArgs).toEqual(["auth", "status"]);
  });

  describe("findSignInUrl", () => {
    it("finds the URL on its own line in the real stdout", () => {
      expect(claudeCodeLogin.findSignInUrl(STDOUT)).toBe(URL);
      expect(claudeCodeLogin.findSignInUrl(STDOUT.replaceAll("\n", "\r\n"))).toBe(URL);
    });

    it("finds nothing before the URL's line arrives", () => {
      expect(claudeCodeLogin.findSignInUrl("Opening browser to sign in…\n")).toBeNull();
      expect(claudeCodeLogin.findSignInUrl("")).toBeNull();
    });

    it("refuses http, other hosts, other paths and extra text", () => {
      for (const line of [
        "http://claude.ai/oauth/authorize?x=1",
        "https://claude.ai.example.com/oauth/authorize?x=1",
        "https://evil.example/oauth/authorize?x=1",
        "https://claude.ai/login?x=1",
        "https://claude.ai/oauth/authorize",
        `visit: ${URL}`,
        `${URL} now`,
        `${"https://claude.ai/oauth/authorize?"}${"a".repeat(5_000)}`,
      ]) {
        expect(claudeCodeLogin.findSignInUrl(`text\n${line}\nmore`), line).toBeNull();
      }
    });
  });

  describe("parseStatus", () => {
    it("reads a signed-out status", () => {
      expect(
        claudeCodeLogin.parseStatus({
          loggedIn: false,
          authMethod: "none",
          apiProvider: "firstParty",
          analyticsDisabled: false,
          projectsDirectory: "/home/agent/.claude/projects",
          configDirectory: "/home/agent/.claude",
          loginExpiresAt: null,
          consoleProfileSignInOffered: true,
        }),
      ).toEqual({
        loggedIn: false,
        authMethod: "none",
        subscriptionType: null,
        email: null,
        loginExpiresAt: null,
      });
    });

    it("reads a signed-in status (made-up values)", () => {
      expect(
        claudeCodeLogin.parseStatus({
          loggedIn: true,
          authMethod: "claude.ai",
          apiProvider: "firstParty",
          email: "person@example.com",
          orgId: "00000000-0000-4000-8000-000000000000",
          orgName: "Example",
          subscriptionType: "max",
          planTier: "max_5x",
          loginExpiresAt: "2027-01-20T00:00:00.000Z",
        }),
      ).toEqual({
        loggedIn: true,
        authMethod: "claude.ai",
        subscriptionType: "max",
        email: "person@example.com",
        loginExpiresAt: "2027-01-20T00:00:00.000Z",
      });
    });

    it("refuses other shapes", () => {
      expect(claudeCodeLogin.parseStatus(null)).toBeNull();
      expect(claudeCodeLogin.parseStatus([])).toBeNull();
      expect(claudeCodeLogin.parseStatus({ loggedIn: "yes", authMethod: "none" })).toBeNull();
      expect(claudeCodeLogin.parseStatus({ loggedIn: true })).toBeNull();
    });
  });
});
