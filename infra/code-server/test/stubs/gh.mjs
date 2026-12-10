#!/usr/bin/env node
// Stub for /usr/bin/gh. It prints what gh 2.106.1 printed: on a real code server, and with made-up
// tokens for a token that GitHub refuses and for more than one account.
import { givesUp, record, scenario, setSignedIn, signedIn, stayAlive, waitFor } from "./lib.mjs";
import { GH_TOKEN, GITHUB_CODE } from "./secrets.mjs";

const args = process.argv.slice(2);
const line = args.join(" ");
const asked = scenario("gh");
const user = asked.user ?? { login: "octocat", id: 583231, name: "The Octocat" };

// The accounts gh holds, the active one first. refused: GitHub has ended the account's token.
// A test may write true for one account that works.
function accounts() {
  const held = signedIn("gh");
  if (held === true) return [user];
  return Array.isArray(held) ? held : [];
}
const [active] = accounts();
record("gh");

function end(code, { out = "", err = "" }) {
  process.stdout.write(out);
  process.stderr.write(err);
  process.exit(code);
}

const SIGNED_OUT =
  "To get started with GitHub CLI, please run:  gh auth login\n" +
  "Alternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n";

// Ends the command when GitHub's API would not answer it.
function needsGitHub(down) {
  if (active === undefined) end(4, { err: SIGNED_OUT });
  if (down) end(1, { err: "error connecting to api.github.com\n" });
  if (active.refused) {
    end(1, {
      out: '{\n  "message": "Bad credentials",\n  "documentation_url": "https://docs.github.com/rest",\n  "status": "401"\n}',
      err: "gh: Bad credentials (HTTP 401)\n",
    });
  }
}

function signOut(account) {
  if (account.refused) {
    end(1, {
      err:
        "failed to revoke GitHub CLI OAuth token: HTTP 404 (Not Found)\nLocal credentials were kept.\n" +
        "Retry, or log out locally without revoking:\n" +
        `  gh auth logout --hostname github.com --user ${account.login} --no-revoke\n`,
    });
  }
  // logoutKeeps: true, or the login of the account that stays signed in.
  if (asked.logoutKeeps !== true && asked.logoutKeeps !== account.login) {
    setSignedIn(
      "gh",
      accounts().filter((one) => one.login !== account.login),
    );
  }
  end(0, { err: `✓ Logged out of github.com account ${account.login}\n` });
}

if (
  line ===
  "auth login --hostname github.com --git-protocol https --web --insecure-storage --scopes workflow"
) {
  // GitHub answered the request for a code with an error. gh asks once.
  if (givesUp("gh", asked.exitEarly)) {
    end(1, { err: "\nfailed to authenticate via web browser: HTTP 503\n" });
  }
  if (!asked.silent) {
    process.stderr.write("\n");
    process.stderr.write(
      "! Failed to copy one-time code to clipboard\n" +
        "  No clipboard utilities available. Please install xsel, xclip, wl-clipboard or Termux:API add-on for termux-clipboard-get/set.\n" +
        `! First copy your one-time code: ${asked.code ?? GITHUB_CODE}\n` +
        "Open this URL to continue in your web browser: https://github.com/login/device\n",
    );
  }
  // The code ran out: the real gh ends by itself.
  if (asked.endsAfterMs !== undefined) {
    const err = "failed to authenticate via web browser: context deadline exceeded\n";
    setTimeout(() => end(1, { err }), asked.endsAfterMs);
  }
  // The person finishes on GitHub's site: the test stands in for them with a file.
  waitFor("finish-gh", () => {
    // The new account is the active one. It takes the place of its own old token.
    setSignedIn("gh", [user, ...accounts().filter((one) => one.login !== user.login)]);
    process.stderr.write(`✓ Authentication complete.\n✓ Logged in as ${user.login}\n`);
    // stays: signed in, but the tool does not end. The real gh ends here.
    if (!asked.stays) process.exit(0);
  });
  stayAlive();
} else if (line === "api user") {
  needsGitHub(asked.apiDown);
  const { login, id, name } = active;
  const more = { node_id: "MDQ6VXNlcjU4MzIzMQ==", type: "User", site_admin: false };
  end(0, { out: `${JSON.stringify({ login, id, name, ...more })}\n` });
} else if (line === "auth token --hostname github.com") {
  if (active === undefined) end(1, { err: "no oauth token found for github.com\n" });
  end(0, { out: `${GH_TOKEN}\n` });
} else if (line === "auth status --hostname github.com --json hosts") {
  const held = accounts().map((account) => ({
    state: account.refused ? "error" : "success",
    ...(account.refused ? { error: "HTTP 401: Bad credentials (https://api.github.com/)" } : {}),
    active: account.login === active.login,
    host: "github.com",
    login: account.login,
    tokenSource: "/home/factory/.config/gh/hosts.yml",
    gitProtocol: "https",
  }));
  end(0, {
    out: `${JSON.stringify({ hosts: held.length > 0 ? { "github.com": held } : {} })}\n`,
  });
} else if (line === "auth logout --hostname github.com") {
  if (active === undefined) end(1, { err: "not logged in to any hosts\n" });
  if (accounts().length > 1) {
    end(1, {
      err: "unable to determine which account to log out of, please specify `--hostname` and `--user`\n",
    });
  }
  signOut(active);
} else if (
  args.length === 6 &&
  args.slice(0, 5).join(" ") === "auth logout --hostname github.com --user"
) {
  const account = accounts().find((one) => one.login === args[5]);
  if (account === undefined) {
    end(1, { err: `not logged in to github.com account ${args[5]}\n` });
  }
  signOut(account);
} else if (line === "auth setup-git --hostname github.com") {
  // setupGitWaits: until the helper stops it.
  if (asked.setupGitWaits) stayAlive();
  else process.exit(active === undefined ? 1 : 0);
} else if (
  args.length === 4 &&
  args[0] === "api" &&
  /^user\/repos\?per_page=100&sort=pushed&page=[123]$/.test(args[1]) &&
  args[2] === "--jq" &&
  args[3] === "[.[] | {full_name, private, description, pushed_at}]"
) {
  needsGitHub(asked.reposDown);
  // Repo number 0 is the one pushed last. The test sets how many there are.
  const page = Number(args[1].slice(-1));
  const repos = [];
  for (let n = (page - 1) * 100; n < Math.min(page * 100, asked.repoCount ?? 0); n += 1) {
    repos.push({
      full_name: `octocat/repo-${n}`,
      private: n % 2 === 1,
      description: n % 3 === 0 ? null : `Repo number ${n}`,
      pushed_at: `2026-12-${String(28 - (n % 28)).padStart(2, "0")}T10:00:00Z`,
    });
  }
  process.stdout.write(`${JSON.stringify(repos)}\n`);
} else {
  end(64, { err: "stub gh: arguments the helper should never send\n" });
}
