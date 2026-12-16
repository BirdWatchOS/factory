import { describe, expect, it } from "vitest";
import { claudeCodeLogin } from "../claude-code/login.ts";
import {
  CHECK_WAIT_MS,
  CODE_WAIT_MS,
  SIGN_IN_MESSAGES,
  STATUS_CACHE_MS,
  URL_WAIT_MS,
  createSignIn,
  type SignInUpdate,
} from "./signin.ts";
import {
  FakeChild,
  FakeClock,
  FakeFs,
  FakeHost,
  SIGN_IN_STDOUT,
  SIGN_IN_URL,
  flushPromises,
} from "./testing/fakes.ts";

const LOGIN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RUNNER = "/opt/factory/runners/0123456789abcdef";
const CODE = "abc123#state456";

function setup() {
  const clock = new FakeClock();
  const host = new FakeHost(new FakeFs());
  const children: FakeChild[] = [];
  const updates: SignInUpdate[] = [];
  const logs: string[] = [];
  const signIn = createSignIn({
    login: claudeCodeLogin,
    spawn: (file, args, options) => {
      const child = new FakeChild(file, args, options);
      children.push(child);
      return child;
    },
    exec: host.exec,
    clock,
    agent: { uid: 1001, gid: 1002 },
    arch: "x64",
    onState: (update) => updates.push(update),
    log: (line) => logs.push(line),
  });
  const child = () => children[children.length - 1]!;
  const states = () => updates.map((update) => update.state);
  return { clock, host, children, child, updates, states, logs, signIn };
}

function printUrl(child: FakeChild): void {
  for (const piece of SIGN_IN_STDOUT) child.print(piece);
}

describe("createSignIn", () => {
  it("runs Claude Code's own sign-in as agent with a small env", () => {
    const { child, signIn } = setup();
    signIn.start(LOGIN, RUNNER);
    expect(child().file).toBe(
      `${RUNNER}/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude`,
    );
    expect(child().args).toEqual(["auth", "login", "--claudeai"]);
    expect(child().options).toEqual({
      uid: 1001,
      gid: 1002,
      cwd: "/home/agent",
      env: {
        HOME: "/home/agent",
        CLAUDE_CONFIG_DIR: "/home/agent/.claude",
        PATH: "/opt/factory/node/bin:/usr/local/bin:/usr/bin:/bin",
        BROWSER: "/bin/true",
      },
    });
    expect(signIn.running()).toBe(true);
  });

  it("goes starting, waiting_for_code, checking, done", async () => {
    const { host, child, updates, states, logs, signIn } = setup();
    signIn.start(LOGIN, RUNNER);
    // The URL arrives in pieces: nothing until its line is whole.
    child().print("Opening browser to sign in…\nIf the browser didn't open, visit:\n");
    child().print(SIGN_IN_URL.slice(0, 30));
    expect(states()).toEqual(["starting"]);
    child().print(`${SIGN_IN_URL.slice(30)}\nPaste code here if prompted >`);
    expect(updates[1]).toEqual({ loginId: LOGIN, state: "waiting_for_code", url: SIGN_IN_URL });

    expect(signIn.submit("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", CODE)).toBe(false);
    expect(signIn.submit(LOGIN, "no-hash")).toBe(false);
    expect(signIn.submit(LOGIN, CODE)).toBe(true);
    expect(child().written).toEqual([`${CODE}\n`]);
    expect(states()).toEqual(["starting", "waiting_for_code", "checking"]);

    host.loggedIn = true;
    child().exit(0);
    await flushPromises();
    expect(updates[3]).toEqual({
      loginId: LOGIN,
      state: "done",
      status: {
        loggedIn: true,
        authMethod: "claude.ai",
        subscriptionType: "max",
        email: "person@example.com",
        loginExpiresAt: "2027-01-20T00:00:00.000Z",
      },
    });
    expect(signIn.running()).toBe(false);
    const status = host.calls.find((call) => call.args.join(" ") === "auth status");
    expect(status?.options).toMatchObject({ uid: 1001, gid: 1002, cwd: "/home/agent" });
    expect(status?.options.env).not.toHaveProperty("BROWSER");
    for (const line of logs) {
      expect(line).not.toContain("claude.ai/oauth");
      expect(line).not.toContain("abc123");
    }
  });

  it("fails when the code is not accepted", async () => {
    const { child, updates, signIn } = setup();
    signIn.start(LOGIN, RUNNER);
    printUrl(child());
    signIn.submit(LOGIN, CODE);
    child().exit(1);
    await flushPromises();
    expect(updates.at(-1)).toEqual({
      loginId: LOGIN,
      state: "failed",
      message: "That code was not accepted. Start the sign-in again.",
    });
  });

  it("fails when no URL appears within 60 s", () => {
    const { clock, child, updates, signIn } = setup();
    signIn.start(LOGIN, RUNNER);
    clock.advance(URL_WAIT_MS - 1);
    expect(updates).toHaveLength(1);
    clock.advance(1);
    expect(child().killed).toBe(true);
    expect(updates.at(-1)).toMatchObject({ state: "failed", message: SIGN_IN_MESSAGES.noUrl });
  });

  it("expires after 10 minutes without a code", () => {
    const { clock, child, states, signIn } = setup();
    signIn.start(LOGIN, RUNNER);
    printUrl(child());
    clock.advance(CODE_WAIT_MS);
    expect(child().killed).toBe(true);
    expect(states()).toEqual(["starting", "waiting_for_code", "expired"]);
    expect(signIn.running()).toBe(false);
  });

  it("gives up when checking the code takes too long", () => {
    const { clock, child, states, signIn } = setup();
    signIn.start(LOGIN, RUNNER);
    printUrl(child());
    signIn.submit(LOGIN, CODE);
    clock.advance(CHECK_WAIT_MS);
    expect(child().killed).toBe(true);
    expect(states().at(-1)).toBe("failed");
  });

  it("fails when Claude Code cannot start or stops early", async () => {
    const first = setup();
    first.signIn.start(LOGIN, RUNNER);
    first.child().fail();
    expect(first.updates.at(-1)).toMatchObject({
      state: "failed",
      message: SIGN_IN_MESSAGES.notStarted,
    });

    const second = setup();
    second.signIn.start(LOGIN, RUNNER);
    second.child().exit(2);
    await flushPromises();
    expect(second.updates.at(-1)).toMatchObject({
      state: "failed",
      message: SIGN_IN_MESSAGES.stopped,
    });

    // Exit 0 without a saved login.
    const third = setup();
    third.signIn.start(LOGIN, RUNNER);
    third.child().exit(0);
    await flushPromises();
    expect(third.updates.at(-1)).toMatchObject({
      state: "failed",
      message: SIGN_IN_MESSAGES.notSaved,
    });
  });

  it("cancel kills the sign-in without a state, and a new start replaces an old one", () => {
    const { child, children, states, signIn } = setup();
    signIn.start(LOGIN, RUNNER);
    signIn.cancel();
    expect(child().killed).toBe(true);
    expect(signIn.current()).toBeNull();
    expect(states()).toEqual(["starting"]);

    signIn.start(LOGIN, RUNNER);
    signIn.start("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", RUNNER);
    expect(children[1]?.killed).toBe(true);
    expect(signIn.current()?.loginId).toBe("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
  });
});

describe("readStatus", () => {
  it("reads signed out (exit 1) and caches for 60 s", async () => {
    const { clock, host, signIn } = setup();
    expect(await signIn.readStatus(RUNNER)).toEqual({
      loggedIn: false,
      authMethod: "none",
      subscriptionType: null,
      email: null,
      loginExpiresAt: null,
    });
    host.loggedIn = true;
    expect((await signIn.readStatus(RUNNER))?.loggedIn).toBe(false);
    expect((await signIn.readStatus(RUNNER, { fresh: true }))?.loggedIn).toBe(true);
    host.loggedIn = false;
    clock.advance(STATUS_CACHE_MS - 1);
    expect((await signIn.readStatus(RUNNER))?.loggedIn).toBe(true);
    clock.advance(1);
    expect((await signIn.readStatus(RUNNER))?.loggedIn).toBe(false);
  });
});
