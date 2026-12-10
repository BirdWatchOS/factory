// The texts here are what the real tools printed on a code server on 2026-12-10: gh 2.106.1,
// codex 0.175.0, Claude Code 2.1.337 and T3 Code's server. For a refused token and for two
// accounts, gh 2.106.1 was given made-up tokens.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CODEX_DEVICE_URL,
  claudeSignIn,
  claudeStatus,
  codexSignIn,
  environmentIdFrom,
  gitIdentity,
  GITHUB_DEVICE_URL,
  githubLogins,
  githubRefused,
  githubSignIn,
  githubUser,
  httpError,
  reposPage,
  stripEscapes,
  t3Pairing,
  t3Projects,
  t3Token,
} from "./tools.mjs";

const GH_LOGIN =
  "\n! Failed to copy one-time code to clipboard\n" +
  "  No clipboard utilities available. Please install xsel, xclip, wl-clipboard or Termux:API add-on for termux-clipboard-get/set.\n" +
  "! First copy your one-time code: 00DA-32BC\n" +
  "Open this URL to continue in your web browser: https://github.com/login/device\n";

const CODEX_LOGIN =
  "\nWelcome to Codex [v\u001b[90m0.175.0\u001b[0m]\n\u001b[90mOpenAI's command-line coding agent\u001b[0m\n\n" +
  "Follow these steps to sign in with ChatGPT using device code authorization:\n\n" +
  "1. Open this link in your browser and sign in to your account\n" +
  "   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n\n" +
  "2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m\n" +
  "   \u001b[94mTJ3Y-Z4GT8\u001b[0m\n\n" +
  "\u001b[90mContinue only if you started this login in Codex. If a website or another person gave you this code, cancel.\u001b[0m\n\n";

const CLAUDE_LINK =
  "https://claude.ai/oauth/authorize?c-0123456789abcdefgh_ABCDEFGHIJKLMNOPQRSTUVWX";
const CLAUDE_LOGIN =
  "Opening browser to sign in…\n" +
  `If the browser didn't open, visit:\n${CLAUDE_LINK}\n` +
  "Paste code here if prompted > ";

test("gh sign-in: the code from stderr, and always the fixed link", () => {
  assert.deepEqual(githubSignIn(GH_LOGIN), { url: GITHUB_DEVICE_URL, code: "00DA-32BC" });
  assert.equal(GITHUB_DEVICE_URL, "https://github.com/login/device");
});

test("gh sign-in: a link in the output is never used", () => {
  const forged = GH_LOGIN.replace("https://github.com/login/device", "https://evil.example/device");
  assert.equal(githubSignIn(forged).url, "https://github.com/login/device");
});

test("gh sign-in: nothing until the code's line is whole", () => {
  assert.equal(githubSignIn(""), null);
  assert.equal(githubSignIn("\n! Failed to copy one-time code to clipboard\n"), null);
  const cut = GH_LOGIN.indexOf("00DA-32BC") + "00DA-32BC".length;
  assert.equal(githubSignIn(GH_LOGIN.slice(0, cut)), null, "the line has no end yet");
  assert.equal(githubSignIn(GH_LOGIN.slice(0, cut - 3)), null, "half a code");
  assert.deepEqual(githubSignIn(GH_LOGIN.slice(0, cut + 1)).code, "00DA-32BC");
});

test("gh sign-in: a code of another shape is not a code", () => {
  const line = (code) => `! First copy your one-time code: ${code}\n`;
  assert.equal(githubSignIn(line("00DA-32BCX")), null);
  assert.equal(githubSignIn(line("00DA-32BC-11")), null);
  assert.equal(githubSignIn(line("00da-32bc")), null);
  assert.equal(githubSignIn(line("00DA32BC")), null);
});

// What gh 2.106.1 printed when a stand-in for GitHub answered with an error, cut the connection, or
// was not there.
test("gh sign-in: the HTTP error it gave up with, and null when no answer came", () => {
  const gaveUp = (why) => `\nfailed to authenticate via web browser: ${why}\n`;
  assert.equal(httpError(gaveUp("HTTP 503")), "HTTP 503");
  assert.equal(httpError(gaveUp("HTTP 429")), "HTTP 429");
  const post = 'Post "https://github.com/login/device/code":';
  assert.equal(httpError(gaveUp(`${post} EOF`)), null);
  const refused = "dial tcp 127.0.0.1:9: connect: connection refused";
  assert.equal(httpError(gaveUp(`${post} proxyconnect tcp: ${refused}`)), null);
  assert.equal(httpError(""), null);
});

test("codex sign-in: the link and the code from stdout, colour codes stripped", () => {
  assert.deepEqual(codexSignIn(CODEX_LOGIN), { url: CODEX_DEVICE_URL, code: "TJ3Y-Z4GT8" });
  assert.equal(CODEX_DEVICE_URL, "https://auth.openai.com/codex/device");
  assert.equal(stripEscapes("\u001b[94mTJ3Y-Z4GT8\u001b[0m"), "TJ3Y-Z4GT8");
});

test("codex sign-in: the link must be exactly the known one", () => {
  const link = "https://auth.openai.com/codex/device";
  assert.equal(
    codexSignIn(CODEX_LOGIN.replace(link, "https://auth.openai.com/codex/device2")),
    null,
  );
  assert.equal(codexSignIn(CODEX_LOGIN.replace(link, "https://evil.example/codex/device")), null);
  assert.equal(codexSignIn(CODEX_LOGIN.replace(link, `${link}?next=https://evil.example`)), null);
});

test("codex sign-in: the code is on the line after 'one-time code', and whole", () => {
  assert.equal(codexSignIn(CODEX_LOGIN.replace("TJ3Y-Z4GT8", "TJ3Y-Z4GT")), null, "4 and 4");
  assert.equal(codexSignIn(CODEX_LOGIN.replace("TJ3Y-Z4GT8", "TJ3Y-Z4GT89")), null, "4 and 6");
  const before = CODEX_LOGIN.slice(0, CODEX_LOGIN.indexOf("   \u001b[94mTJ3Y"));
  assert.equal(codexSignIn(before), null, "the code's line is not there yet");
  assert.equal(codexSignIn(`${before}   \u001b[94mTJ3Y-Z4GT8`), null, "the line has no end yet");
  // A code-like text elsewhere does not count.
  const elsewhere = CODEX_LOGIN.replace("TJ3Y-Z4GT8", "soon").replace("Welcome", "ABCD-EFGHI");
  assert.equal(codexSignIn(elsewhere), null);
});

test("claude sign-in: the link from stdout, and no code", () => {
  assert.deepEqual(claudeSignIn(CLAUDE_LOGIN), { url: CLAUDE_LINK, code: null });
});

test("claude sign-in: nothing until the link's line is whole", () => {
  assert.equal(claudeSignIn("Opening browser to sign in…\n"), null);
  const cut = CLAUDE_LOGIN.indexOf(CLAUDE_LINK) + 50;
  assert.equal(claudeSignIn(CLAUDE_LOGIN.slice(0, cut)), null, "half a link");
  const whole = CLAUDE_LOGIN.indexOf(CLAUDE_LINK) + CLAUDE_LINK.length;
  assert.equal(claudeSignIn(CLAUDE_LOGIN.slice(0, whole)), null, "the line has no end yet");
  assert.equal(claudeSignIn(CLAUDE_LOGIN.slice(0, whole + 1)).url, CLAUDE_LINK);
});

test("claude sign-in: only a link to claude.ai's sign-in page, of a sane length", () => {
  const withLink = (link) => `If the browser didn't open, visit:\n${link}\n`;
  assert.equal(claudeSignIn(withLink("https://claude.ai.evil.example/oauth/authorize?x")), null);
  assert.equal(claudeSignIn(withLink("http://claude.ai/oauth/authorize?x")), null);
  assert.equal(
    claudeSignIn(withLink("https://evil.example/?https://claude.ai/oauth/authorize")),
    null,
  );
  assert.equal(
    claudeSignIn(withLink(`https://claude.ai/oauth/authorize?${"x".repeat(600)}`)),
    null,
  );
  assert.equal(claudeSignIn(withLink("https://claude.ai/oauth/authorize?")), null);
});

test("gh api user: login, id and name", () => {
  const out = JSON.stringify({ login: "octocat", id: 583231, name: "The Octocat", type: "User" });
  assert.deepEqual(githubUser(out), { login: "octocat", id: 583231, name: "The Octocat" });
  assert.deepEqual(githubUser(JSON.stringify({ login: "octocat", id: 1, name: null })), {
    login: "octocat",
    id: 1,
    name: null,
  });
});

test("gh api user: anything else is not an account", () => {
  assert.equal(githubUser(""), null);
  assert.equal(githubUser("null"), null);
  assert.equal(githubUser('{"message":"Bad credentials"}'), null);
  assert.equal(githubUser(JSON.stringify({ login: "a b", id: 1 })), null);
  assert.equal(githubUser(JSON.stringify({ login: "x".repeat(101), id: 1 })), null);
  assert.equal(githubUser(JSON.stringify({ login: 7, id: 1 })), null);
});

test("gh api user: a name is one line, and an odd id is dropped", () => {
  const user = githubUser(JSON.stringify({ login: "octocat", id: "583231", name: " A\nB\u0007 " }));
  assert.deepEqual(user, { login: "octocat", id: null, name: "AB" });
});

test("gh api user: GitHub refused the token, or something else went wrong", () => {
  assert.equal(githubRefused("gh: Bad credentials (HTTP 401)\n"), true);
  for (const other of [
    "",
    "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n",
    "To get started with GitHub CLI, please run:  gh auth login\n",
    "gh: API rate limit exceeded for user ID 583231. (HTTP 403)\n",
    "gh: Server Error (HTTP 502)\n",
    "gh: something else (HTTP 4012)\n",
  ]) {
    assert.equal(githubRefused(other), false, other);
  }
});

test("gh auth status --json hosts: the accounts gh holds", () => {
  const held = (login, active) => ({
    state: "error",
    error: "HTTP 401: Bad credentials (https://api.github.com/)",
    active,
    host: "github.com",
    login,
    tokenSource: "/home/factory/.config/gh/hosts.yml",
    gitProtocol: "https",
  });
  const out = (hosts) => `${JSON.stringify({ hosts })}\n`;
  assert.deepEqual(
    githubLogins(out({ "github.com": [held("octocat", true), held("mona", false)] })),
    ["octocat", "mona"],
  );
  assert.deepEqual(githubLogins(out({})), []);
  // Only github.com, and only what can be an account's name.
  const odd = [held("a b", true), held("", false), { active: true }, null, held("ok", false)];
  assert.deepEqual(githubLogins(out({ "github.com": odd, "ghe.example": [held("x", true)] })), [
    "ok",
  ]);
  assert.deepEqual(githubLogins(""), []);
  assert.deepEqual(githubLogins('{"hosts":{"github.com":"octocat"}}'), []);
});

test("git's name and email for a GitHub account", () => {
  assert.deepEqual(gitIdentity({ login: "octocat", id: 583231, name: "The Octocat" }), {
    name: "The Octocat",
    email: "583231+octocat@users.noreply.github.com",
  });
  assert.deepEqual(gitIdentity({ login: "octocat", id: null, name: null }), {
    name: "octocat",
    email: null,
  });
});

test("claude auth status --json", () => {
  const signedOut = JSON.stringify(
    {
      loggedIn: false,
      authMethod: "none",
      apiProvider: "firstParty",
      analyticsDisabled: false,
      projectsDirectory: "/home/factory/.claude/projects",
      configDirectory: "/home/factory/.claude",
      loginExpiresAt: null,
      consoleProfileSignInOffered: true,
    },
    null,
    2,
  );
  assert.deepEqual(claudeStatus(signedOut), { signedIn: false, login: null });
  assert.deepEqual(claudeStatus('{"loggedIn":true,"authMethod":"claude.ai","email":"a@b.co"}'), {
    signedIn: true,
    login: "a@b.co",
  });
  assert.deepEqual(claudeStatus('{"loggedIn":true}'), { signedIn: true, login: null });
  assert.deepEqual(claudeStatus('{"loggedIn":true,"email":42}'), { signedIn: true, login: null });
  assert.deepEqual(claudeStatus(`{"loggedIn":true,"email":"${"x".repeat(101)}"}`), {
    signedIn: true,
    login: null,
  });
  assert.deepEqual(claudeStatus('{"loggedIn":"true"}'), { signedIn: false, login: null });
  assert.deepEqual(claudeStatus("not json"), { signedIn: false, login: null });
  assert.deepEqual(claudeStatus(""), { signedIn: false, login: null });
});

test("a page of the GitHub repo list", () => {
  const page = reposPage(
    JSON.stringify([
      {
        full_name: "octocat/Hello-World",
        private: false,
        description: "My first repository on GitHub!",
        pushed_at: "2026-12-01T10:00:00Z",
      },
      { full_name: "octocat/secret", private: true, description: null, pushed_at: null },
      { full_name: "not a repo", private: false },
      { full_name: "octocat/odd", private: "yes", description: " \n ", pushed_at: "yesterday" },
    ]),
  );
  assert.deepEqual(page, {
    repos: [
      {
        repo: "octocat/Hello-World",
        private: false,
        description: "My first repository on GitHub!",
        pushedAt: "2026-12-01T10:00:00Z",
      },
      { repo: "octocat/secret", private: true, description: null, pushedAt: null },
      { repo: "octocat/odd", private: false, description: null, pushedAt: null },
    ],
    full: false,
  });
  const hundred = Array.from({ length: 100 }, (_, n) => ({ full_name: `o/r${n}` }));
  assert.equal(reposPage(JSON.stringify(hundred)).full, true);
  assert.equal(reposPage("{}"), null);
  assert.equal(reposPage("gh: Bad credentials"), null);
  const long = reposPage(JSON.stringify([{ full_name: "o/r", description: "d".repeat(500) }]));
  assert.equal(long.repos[0].description.length, 300);
});

// GET /api/projects on the test server, 2026-12-10.
const T3_LIST = {
  projects: [
    {
      id: "fe8826f7-c99e-4528-9a5b-97275c0e29ca",
      title: "Hello-World",
      workspaceRoot: "/home/factory/projects/octocat/Hello-World",
      repositoryIdentity: {
        canonicalKey: "github.com/octocat/hello-world",
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/octocat/Hello-World.git",
        },
        rootPath: "/home/factory/projects/octocat/Hello-World",
        displayName: "octocat/Hello-World",
        provider: "github",
        owner: "octocat",
        name: "Hello-World",
      },
      faviconPath: null,
      projectIcon: null,
      defaultModelSelection: null,
      defaultThreadEnvMode: null,
      autoPull: false,
      scripts: [],
      trackedFolders: [],
      pinnedAt: null,
      archivedAt: null,
      createdAt: "2026-12-10T07:29:21.425Z",
      updatedAt: "2026-12-10T07:29:21.425Z",
      deletedAt: null,
    },
  ],
  updatedAt: "2026-12-10T07:54:30.086Z",
};

test("T3's project list", () => {
  assert.deepEqual(t3Projects(T3_LIST), [
    {
      path: "/home/factory/projects/octocat/Hello-World",
      title: "Hello-World",
      repo: "octocat/Hello-World",
      identified: true,
      archived: false,
      deleted: false,
    },
  ]);
});

test("T3's project list: archived, deleted, other git hosts and odd entries", () => {
  const project = T3_LIST.projects[0];
  const list = t3Projects({
    projects: [
      { ...project, archivedAt: "2026-12-10T08:00:00.000Z" },
      { ...project, deletedAt: "2026-12-10T08:00:00.000Z" },
      { ...project, repositoryIdentity: { ...project.repositoryIdentity, provider: "gitlab" } },
      { ...project, repositoryIdentity: null },
      { ...project, repositoryIdentity: undefined, archivedAt: undefined },
      { ...project, repositoryIdentity: { provider: "github", owner: "../x", name: "y" } },
      { ...project, workspaceRoot: "relative/path" },
      { ...project, workspaceRoot: `/${"x".repeat(400)}` },
      { ...project, workspaceRoot: 7 },
      { ...project, title: "", workspaceRoot: "/srv/thing" },
      null,
    ],
  });
  assert.deepEqual(
    list.map((item) => [item.repo, item.identified, item.archived, item.deleted]),
    [
      ["octocat/Hello-World", true, true, false],
      ["octocat/Hello-World", true, false, true],
      [null, true, false, false],
      [null, false, false, false],
      [null, false, false, false],
      [null, true, false, false],
      ["octocat/Hello-World", true, false, false],
    ],
  );
  assert.equal(list.at(-1).title, "thing", "no title: the folder's name");
  assert.equal(t3Projects({}), null);
  assert.equal(t3Projects(null), null);
  assert.equal(t3Projects({ projects: "none" }), null);
});

test("T3's session token: one line", () => {
  const token = "x".repeat(310);
  // The real tool prints 312 bytes: the token and two line ends.
  assert.equal(t3Token(`${token}\n\n`), token);
  assert.equal(t3Token(`${token}\n`), token);
  assert.equal(t3Token(`${token}\nmore\n`), null);
  assert.equal(t3Token(""), null);
  assert.equal(t3Token("[12:00:00.000] ERROR (#17): boom\n    at run (bin.mjs:1:1)\n"), null);
  assert.equal(t3Token("short"), null);
});

test("T3's pairing answer", () => {
  const out = JSON.stringify(
    {
      id: "p1",
      credential: "tok",
      scopes: ["orchestration:read"],
      expiresAt: "2026-12-10T08:10:00.000Z",
    },
    null,
    2,
  );
  assert.deepEqual(t3Pairing(`${out}\n\n`), {
    token: "tok",
    expiresAt: "2026-12-10T08:10:00.000Z",
  });
  assert.equal(t3Pairing("[12:00:00.000] ERROR (#17): boom\n    at run (bin.mjs:1:1)\n"), null);
  assert.equal(t3Pairing('{"credential": 5, "expiresAt": "x"}'), null);
  assert.equal(t3Pairing(""), null);
});

test("T3's environment id", () => {
  assert.equal(
    environmentIdFrom("7d488042-6583-4960-8e9c-6bf76cd5135f\n"),
    "7d488042-6583-4960-8e9c-6bf76cd5135f",
  );
  assert.equal(environmentIdFrom(""), null);
  assert.equal(environmentIdFrom("two words"), null);
  assert.equal(environmentIdFrom(undefined), null);
  assert.equal(environmentIdFrom("x".repeat(101)), null);
});
