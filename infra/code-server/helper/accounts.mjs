// Sign-ins on a code server: GitHub (gh), Codex and Claude Code. One driver per kind starts the
// tool's own sign-in, reads the link and the code it prints, and asks the tool's status command
// how it ended. The tokens stay with the tools. Nothing a tool prints is logged, stored or
// returned, except the link and the code; the log gets fixed lines only.
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { HelperError } from "./errors.mjs";
import { closing, run, start, stop } from "./run.mjs";
import { KINDS } from "./store.mjs";
import {
  claudeSignIn,
  claudeStatus,
  codexSignIn,
  gitIdentity,
  githubLogins,
  githubRefused,
  githubSignIn,
  githubUser,
  httpError,
  reposPage,
} from "./tools.mjs";

// Only the first 64 KB a tool prints are searched for the link. The real tools print under 1 KB.
const OUTPUT_MAX = 65536;
// A sign-in tool may end by itself when its code runs out, just before the helper's own limit:
// GitHub's codes live 899 s, so gh always does. An end this close to the limit is "expired".
const RAN_OUT_MS = 10_000;
const REPO_PAGES = [1, 2, 3];
// gh's own --jq: four fields of each repo, not the 5 KB GitHub sends for one.
const REPO_FIELDS = "[.[] | {full_name, private, description, pushed_at}]";

function drivers(config) {
  const { limits } = config;
  return {
    github: {
      file: config.gh,
      login: [
        "auth",
        "login",
        "--hostname",
        "github.com",
        "--git-protocol",
        "https",
        "--web",
        "--insecure-storage",
        "--scopes",
        "workflow",
      ],
      // Never --no-revoke: signing out also ends the token at GitHub.
      logout: ["auth", "logout", "--hostname", "github.com"],
      prints: "stderr",
      stdin: "ignore",
      parse: githubSignIn,
      needsCode: false,
      lifeMs: limits.githubSignInMs,
    },
    codex: {
      file: config.codex,
      login: ["login", "--device-auth"],
      logout: ["logout"],
      prints: "stdout",
      stdin: "ignore",
      parse: codexSignIn,
      needsCode: false,
      lifeMs: limits.codexSignInMs,
    },
    claude: {
      file: config.claude,
      // Never "claude setup-token": it prints a long-lived token.
      login: ["auth", "login", "--claudeai"],
      logout: ["auth", "logout"],
      prints: "stdout",
      // Stays open: the person's code is written to it.
      stdin: "pipe",
      parse: claudeSignIn,
      needsCode: true,
      lifeMs: limits.claudeSignInMs,
    },
  };
}

// How the tool of a failed sign-in ended, for the log: fixed words and numbers, never its text.
function ending(signIn) {
  if (signIn.reason === "no_link") return "no link in time";
  const { exitCode, signalCode } = signIn.child;
  const exit = `exit ${exitCode ?? signalCode}`;
  return signIn.httpError === null ? exit : `${exit}, ${signIn.httpError}`;
}

// Resolves with the promise's value, or with undefined after ms.
function within(promise, ms) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export function createAccounts(config, store, log) {
  const { limits } = config;
  const tools = drivers(config);
  const toolOptions = {
    env: config.childEnv,
    cwd: config.home,
    timeoutMs: limits.statusMs,
    graceMs: limits.killGraceMs,
  };
  const quiet = { ...toolOptions, stdout: "ignore", stderr: "ignore" };
  let githubAccount = null; // the last "gh api user" answer, for git's name and email
  let tokenRefused = false; // GitHub refused the token gh holds, and has taken none since

  const accounts = {};
  for (const kind of KINDS) {
    accounts[kind] = {
      status: null, // "signed_in" or "signed_out", once the tool was asked
      login: null,
      checkedAt: 0,
      checking: null,
      signIn: null, // set while a sign-in waits for the person
      problem: null,
      queue: Promise.resolve(),
    };
  }

  // One step per kind at a time: a second login waits for the first and gets its sign-in.
  function locked(kind, step) {
    const account = accounts[kind];
    const result = account.queue.then(step);
    account.queue = result.catch(() => {});
    return result;
  }

  // Asks the tool itself. Only exit codes and what tools.mjs names are read. Null is no answer:
  // the tool ran out of time or could not start, which says nothing about the account.
  async function readStatus(kind) {
    if (kind === "codex") {
      const status = await run(config.codex, ["login", "status"], quiet);
      return status.code === null ? null : { signedIn: status.code === 0, login: null };
    }
    if (kind === "claude") {
      const args = ["auth", "status", "--json"];
      const status = await run(config.claude, args, { ...toolOptions, stderr: "ignore" });
      return status.code === null ? null : claudeStatus(status.stdout);
    }
    const user = await run(config.gh, ["api", "user"], toolOptions);
    githubAccount = user.code === 0 ? githubUser(user.stdout) : null;
    if (githubAccount !== null) {
      tokenRefused = false;
      store.setGithubLogin(githubAccount.login);
      return { signedIn: true, login: githubAccount.login };
    }
    // A refused token needs a new sign-in. It is remembered: gh still holds that token, so while
    // GitHub does not answer, "gh auth token" below would call it signed in.
    if (githubRefused(user.stderr)) tokenRefused = true;
    if (tokenRefused) return { signedIn: false, login: null };
    // GitHub did not answer, but gh may still hold a token. The token itself is never read: its
    // pipe is closed.
    const token = await run(config.gh, ["auth", "token", "--hostname", "github.com"], quiet);
    if (token.code === null) return null;
    return token.code === 0
      ? { signedIn: true, login: store.githubLogin() }
      : { signedIn: false, login: null };
  }

  // The kind's status: from memory while it is fresh, else from the tool. force asks the tool
  // again, after any check that is running already (that one may have started too early). Resolves
  // false when the tool gave no answer: the last known status then stays.
  function check(kind, force = false) {
    const account = accounts[kind];
    if (!force) {
      if (account.checking !== null) return account.checking;
      const age = Date.now() - account.checkedAt;
      if (account.status !== null && age < limits.statusFreshMs) return Promise.resolve(true);
    }
    const mine = (account.checking ?? Promise.resolve())
      .then(() => readStatus(kind))
      .then((result) => {
        if (result === null) return false;
        account.status = result.signedIn ? "signed_in" : "signed_out";
        account.login = result.signedIn ? result.login : null;
        account.checkedAt = Date.now();
        if (result.signedIn) endLeftover(account);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        if (account.checking === mine) account.checking = null;
      });
    account.checking = mine;
    return mine;
  }

  // How a sign-in ended is told only once, so a tool that gives no answer is asked twice.
  async function checkTwice(kind) {
    if (!(await check(kind, true)) && !closing()) await check(kind, true);
  }

  // The status command says signed in, but the sign-in tool still runs. No tool is known to do
  // that, and none was seen signing in, so the helper does not count on the tool ending: it gets
  // a moment, then it is stopped. settle() then finds the account signed in.
  function endLeftover(account) {
    const signIn = account.signIn;
    if (signIn === null || signIn.ended || signIn.leftover) return;
    signIn.leftover = true;
    setTimeout(() => {
      if (!signIn.ended) stop(signIn.child, limits.killGraceMs);
    }, limits.toolEndMs);
  }

  function view(kind) {
    const account = accounts[kind];
    const signIn = account.signIn;
    if (signIn !== null) {
      return {
        status: "pending",
        login: null,
        signIn: {
          id: signIn.id,
          url: signIn.url,
          code: signIn.code,
          needsCode: signIn.needsCode,
          expiresAt: signIn.expiresAt,
        },
        problem: null,
      };
    }
    return {
      status: account.status ?? "signed_out",
      login: account.login,
      signIn: null,
      problem: account.problem,
    };
  }

  // The name and email git puts in commits: the GitHub account's, or none after a sign-out. Only
  // what the helper set itself is replaced or removed. Any other value is the person's own.
  async function setIdentity({ name, email }) {
    for (const [key, value] of [
      ["user.name", name],
      ["user.email", email],
    ]) {
      const args = ["config", "--global", "--get", key];
      const read = await run(config.git, args, { ...toolOptions, stderr: "ignore" });
      if (read.code === null) continue; // no answer
      const current = read.stdout.replace(/\n$/, "");
      const mine = current === store.gitValue(key);
      if (!mine && (value === null || current.trim() !== "")) {
        store.setGitValue(key, null);
        continue;
      }
      // "--": a name from GitHub may start with a dash.
      const change = value === null ? ["--unset", key] : ["--", key, value];
      const changed = await run(config.git, ["config", "--global", ...change], quiet);
      if (changed.code === 0) store.setGitValue(key, value);
    }
  }

  // After a GitHub sign-in: git uses gh's token for github.com, and commits get a name and an
  // email.
  async function prepareGit() {
    await run(config.gh, ["auth", "setup-git", "--hostname", "github.com"], quiet);
    if (githubAccount !== null) await setIdentity(gitIdentity(githubAccount));
  }

  // The tool has ended. Its status command says how: signed in means it worked, whatever the
  // tool printed or however it exited.
  async function settle(kind, signIn) {
    const account = accounts[kind];
    clearTimeout(signIn.timer);
    // Read before the check, which takes a while. expiresAt is 0 until the link was found.
    const ranOut = signIn.expiresAt > 0 && Date.now() >= signIn.expiresAt - RAN_OUT_MS;
    // gh has a new token now. What GitHub said about the old one is over.
    if (kind === "github" && signIn.child.exitCode === 0) tokenRefused = false;
    await checkTwice(kind);
    let outcome = "failed";
    if (account.status === "signed_in") outcome = "signed_in";
    else if (signIn.reason === "cancelled") outcome = "cancelled";
    else if (signIn.reason === "expired") outcome = "expired";
    else if (signIn.codeSent) outcome = "bad_code";
    else if (ranOut) outcome = "expired";
    // Before the account shows as signed in: a clone right after it needs git to be ready.
    if (outcome === "signed_in" && kind === "github") await prepareGit();
    // The helper itself is ending: the next one reports this sign-in, and sets git up if it worked.
    if (closing()) return;
    if (account.signIn === signIn) account.signIn = null;
    account.problem = outcome === "signed_in" || outcome === "cancelled" ? null : outcome;
    store.setWaiting(kind, false);
    log(`${kind} sign-in ended: ${outcome}${outcome === "failed" ? ` (${ending(signIn)})` : ""}`);
  }

  // Starts the tool and watches its output for the link (and the code). signIn.link resolves true
  // when they are there, false when the tool ended first; signIn.done once the end is settled.
  function begin(kind) {
    const tool = tools[kind];
    const child = start(tool.file, tool.login, {
      env: config.childEnv,
      cwd: config.home,
      stdin: tool.stdin,
    });
    const signIn = {
      id: randomBytes(16).toString("hex"),
      child,
      url: null,
      code: null,
      needsCode: tool.needsCode,
      expiresAt: 0,
      timer: undefined,
      reason: null, // why the helper stopped the tool, when it did
      codeSent: false,
      ended: false,
      leftover: false, // signed in already, and about to be stopped
      httpError: null, // what the provider answered a tool that gave up before its link
    };
    let linkFound;
    signIn.link = new Promise((resolve) => {
      linkFound = resolve;
    });

    let text = "";
    const printed = tool.prints === "stderr" ? child.stderr : child.stdout;
    printed.setEncoding("utf8");
    printed.on("data", (chunk) => {
      // After the link, and past the first 64 KB, the output is drained unread.
      if (signIn.url !== null || text.length > OUTPUT_MAX) return;
      text += chunk;
      const found = tool.parse(text);
      if (found === null) return;
      signIn.url = found.url;
      signIn.code = found.code;
      text = "";
      linkFound(true);
    });
    (tool.prints === "stderr" ? child.stdout : child.stderr).resume();
    // The tool may end while a code is being written to it.
    child.stdin?.on("error", () => {});

    signIn.done = new Promise((resolve) => {
      const onEnd = () => {
        if (signIn.ended) return;
        signIn.ended = true;
        signIn.httpError = httpError(text);
        linkFound(false);
        settle(kind, signIn).then(resolve, resolve);
      };
      child.once("error", onEnd);
      child.once("close", onEnd);
    });
    return signIn;
  }

  // Starts the tool and waits for its link. Resolves with the sign-in, or with null once the tool
  // has ended without a link: by itself, or stopped because the time was up.
  async function startTool(kind, until) {
    if (closing()) return null;
    const signIn = begin(kind);
    log(`${kind} sign-in started`);
    const found = await within(signIn.link, until - Date.now());
    if (found === true && !signIn.ended) return signIn;
    if (!signIn.ended) {
      signIn.reason ??= "no_link";
      stop(signIn.child, limits.killGraceMs);
    }
    await signIn.done;
    return null;
  }

  // Stops the sign-in that is waiting, if there is one, and waits until its end is settled.
  async function halt(account) {
    const signIn = account.signIn;
    if (signIn === null) return;
    signIn.reason ??= "cancelled";
    stop(signIn.child, limits.killGraceMs);
    await signIn.done;
  }

  // gh holds more than one GitHub account when the person added one in a terminal. It then signs
  // out none of them until it is told which one, so it is told each.
  async function signOutOfEach() {
    const args = ["auth", "status", "--hostname", "github.com", "--json", "hosts"];
    const held = await run(config.gh, args, { ...toolOptions, stderr: "ignore" });
    const logins = githubLogins(held.stdout);
    if (logins.length < 2) return;
    for (const login of logins) {
      await run(config.gh, [...tools.github.logout, "--user", login], quiet);
    }
  }

  return {
    /** At helper start: ask every tool, and name the sign-ins the last helper left waiting. */
    start() {
      for (const kind of KINDS) {
        if (!store.waitingSignIns().includes(kind)) {
          check(kind);
          continue;
        }
        locked(kind, async () => {
          const account = accounts[kind];
          account.problem = "stopped"; // unless the tool says that it worked
          await checkTwice(kind);
          const worked = account.status === "signed_in";
          if (worked) account.problem = null;
          // The last helper may have ended before it set git up.
          if (worked && kind === "github") await prepareGit();
          // This helper is ending too: the note stays for the next one.
          if (closing()) return;
          store.setWaiting(kind, false);
          log(`${kind} sign-in ended: ${worked ? "signed_in" : "stopped"}`);
        });
      }
    },

    /** The three accounts, for GET /state. It waits a little for status commands, never long. */
    async views() {
      await within(Promise.all(KINDS.map((kind) => check(kind))), limits.stateWaitMs);
      return Object.fromEntries(KINDS.map((kind) => [kind, view(kind)]));
    },

    /**
     * Starts a sign-in and answers once the tool has printed its link. Never replaces a sign-in
     * that is waiting: it answers with that one. Already signed in: no sign-in is started.
     */
    login(kind) {
      return locked(kind, async () => {
        const account = accounts[kind];
        if (account.signIn !== null) return view(kind);
        await check(kind, true);
        account.problem = null;
        if (account.status === "signed_in") return view(kind);
        const until = Date.now() + limits.linkWaitMs;
        let signIn = await startTool(kind, until);
        // gh and codex ask for their code once, and give up when that one request fails. The person
        // has seen nothing yet, so the tool gets a second start, within the same wait.
        if (
          signIn === null &&
          account.status !== "signed_in" &&
          Date.now() + limits.startAgainMs < until
        ) {
          account.problem = null;
          await sleep(limits.startAgainMs);
          signIn = await startTool(kind, until);
        }
        if (signIn === null) {
          if (account.status === "signed_in") return view(kind);
          throw new HelperError(500, "failed");
        }
        const { lifeMs } = tools[kind];
        signIn.expiresAt = Date.now() + lifeMs;
        signIn.timer = setTimeout(() => {
          signIn.reason ??= "expired";
          stop(signIn.child, limits.killGraceMs);
        }, lifeMs);
        account.signIn = signIn;
        store.setWaiting(kind, true);
        return view(kind);
      });
    },

    /**
     * Hands the code the person pasted to Claude's sign-in, on its stdin, and waits for the tool
     * to end. The caller has checked the code's shape.
     */
    code(id, text) {
      return locked("claude", async () => {
        const signIn = accounts.claude.signIn;
        if (signIn === null || signIn.id !== id || signIn.ended) {
          throw new HelperError(409, "no_sign_in");
        }
        signIn.codeSent = true;
        signIn.child.stdin.write(`${text}\n`);
        const ended = await within(
          signIn.done.then(() => true),
          limits.codeWaitMs,
        );
        if (ended !== true) {
          // Still running: stop it. The status command then says whether the code worked.
          signIn.reason ??= "slow";
          stop(signIn.child, limits.killGraceMs);
          await signIn.done;
        }
        return view("claude");
      });
    },

    /** Stops a waiting sign-in, and clears the last problem. */
    cancel(kind) {
      // Before this call's turn, too: the check of a pasted code keeps the turn until the tool ends.
      halt(accounts[kind]);
      return locked(kind, async () => {
        const account = accounts[kind];
        await halt(account);
        await check(kind);
        account.problem = null;
        return view(kind);
      });
    },

    /** Stops a waiting sign-in and signs the tool out. The status command says whether it did. */
    logout(kind) {
      return locked(kind, async () => {
        const account = accounts[kind];
        await halt(account);
        const left = await run(tools[kind].file, tools[kind].logout, quiet);
        if (kind === "github" && left.code !== null && left.code !== 0) await signOutOfEach();
        await check(kind, true);
        const signedOut = account.status === "signed_out";
        account.problem = signedOut ? null : "logout_failed";
        if (signedOut && kind === "github") {
          store.setGithubLogin(null);
          await setIdentity({ name: null, email: null });
        }
        log(`${kind} sign-out: ${signedOut ? "signed_out" : "logout_failed"}`);
        return view(kind);
      });
    },

    /** The person's GitHub repos, most recently pushed first, at most 300: {repos, more}. */
    async repos() {
      const account = accounts.github;
      await check("github");
      if (account.status !== "signed_in") await check("github", true);
      if (account.status !== "signed_in") throw new HelperError(409, "github_signed_out");
      const pages = await Promise.all(
        REPO_PAGES.map((page) =>
          run(
            config.gh,
            ["api", `user/repos?per_page=100&sort=pushed&page=${page}`, "--jq", REPO_FIELDS],
            { ...toolOptions, timeoutMs: limits.reposMs, stderr: "ignore", maxBytes: 4 << 20 },
          ),
        ),
      );
      const repos = new Map();
      let more = false;
      for (const result of pages) {
        const page = result.code === 0 ? reposPage(result.stdout) : null;
        if (page === null) {
          // The sign-in may have gone since the last check.
          await check("github", true);
          const code = account.status === "signed_in" ? "failed" : "github_signed_out";
          throw new HelperError(code === "failed" ? 500 : 409, code);
        }
        for (const repo of page.repos) {
          if (!repos.has(repo.repo.toLowerCase())) repos.set(repo.repo.toLowerCase(), repo);
        }
        more = page.full;
        if (!more) break;
      }
      return { repos: [...repos.values()], more };
    },
  };
}
