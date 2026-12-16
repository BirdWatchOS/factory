/**
 * Fakes for the supervisor's tests: Redis that runs the machine scripts' rules in memory, a file
 * system, systemd and friends behind one Exec, a clock and a child process. Not part of the
 * supervisor's files (scripts/embed-runner.ts skips testing/).
 */
import {
  FORGET_SCRIPT,
  ORDER_SCRIPT,
  POLL_SCRIPT,
  RELEASE_FENCE_SCRIPT,
  REPORT_SCRIPT,
  STOP_SCRIPT,
} from "../../machine/keys.ts";
import type { RedisArg, RedisClient } from "../../runner/redis.ts";
import { RedisError } from "../../runner/redis.ts";
import type { ChildLike, Clock, SpawnAs } from "../signin.ts";
import type { SupervisorFs } from "../state.ts";
import { statePath } from "../state.ts";
import type { Exec, ExecOptions, ExecResult } from "../units.ts";

export class FakeClock implements Clock {
  t: number;
  private nextId = 1;
  private timers: { id: number; at: number; fn: () => void }[] = [];

  constructor(start = 1_700_000_000_000) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.push({ id, at: this.t + ms, fn });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((timer) => timer.id !== handle);
  }

  /** Moves time on, running each timer that comes due, in order. */
  advance(ms: number): void {
    const target = this.t + ms;
    for (;;) {
      const due = this.timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.timers = this.timers.filter((timer) => timer !== due);
      this.t = due.at;
      due.fn();
    }
    this.t = target;
  }
}

export class FakeFs implements SupervisorFs {
  files = new Map<string, { data: string; mode: number; mtime: number }>();
  dirs = new Set<string>(["/"]);
  private tick = 0;

  async readFile(path: string): Promise<string> {
    const entry = this.files.get(path);
    if (!entry) throw new Error(`ENOENT: ${path}`);
    return entry.data;
  }

  async writeFile(path: string, data: string, mode: number): Promise<void> {
    if (!this.dirs.has(parent(path))) throw new Error(`ENOENT: ${parent(path)}`);
    this.tick += 1;
    this.files.set(path, { data, mode, mtime: this.tick });
  }

  async mkdir(path: string): Promise<void> {
    for (let dir = path; dir !== "/"; dir = parent(dir)) this.dirs.add(dir);
  }

  async rename(from: string, to: string): Promise<void> {
    for (const [path, entry] of Array.from(this.files)) {
      if (path === from || path.startsWith(`${from}/`)) {
        this.files.delete(path);
        this.files.set(to + path.slice(from.length), entry);
      }
    }
    for (const dir of Array.from(this.dirs)) {
      if (dir === from || dir.startsWith(`${from}/`)) {
        this.dirs.delete(dir);
        this.dirs.add(to + dir.slice(from.length));
      }
    }
  }

  async rm(path: string): Promise<void> {
    for (const file of Array.from(this.files.keys())) {
      if (file === path || file.startsWith(`${path}/`)) this.files.delete(file);
    }
    for (const dir of Array.from(this.dirs)) {
      if (dir === path || dir.startsWith(`${path}/`)) this.dirs.delete(dir);
    }
  }

  async readdir(path: string): Promise<string[]> {
    const names = new Set<string>();
    for (const entry of [...this.files.keys(), ...this.dirs]) {
      if (entry !== path && parent(entry) === path) names.add(entry.slice(path.length + 1));
    }
    return [...names].sort();
  }

  async mtimeMs(path: string): Promise<number | null> {
    return this.files.get(path)?.mtime ?? (this.dirs.has(path) ? 0 : null);
  }

  /** A file written now, with its folders. */
  put(path: string, data: string): void {
    void this.mkdir(parent(path));
    this.tick += 1;
    this.files.set(path, { data, mode: 0o644, mtime: this.tick });
  }
}

function parent(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash <= 0 ? "/" : path.slice(0, slash);
}

/** In-memory Redis with the commands and machine scripts the supervisor uses. */
export class FakeRedis implements RedisClient {
  strings = new Map<string, string>();
  hashes = new Map<string, Map<string, string>>();
  ttls = new Map<string, number>();
  calls: string[][] = [];
  /** The next this many commands fail, as when Redis cannot be reached. */
  failNext = 0;
  /** Runs before each EVAL, so a test can change things between two calls. */
  beforeEval: ((script: string) => void) | null = null;

  async command(args: readonly RedisArg[]): Promise<unknown> {
    const call = args.map(String);
    this.calls.push(call);
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new RedisError("Redis request failed (TypeError)");
    }
    return this.run(call);
  }

  async pipeline(commands: readonly (readonly RedisArg[])[]): Promise<unknown[]> {
    const results: unknown[] = [];
    for (const args of commands) results.push(await this.command(args));
    return results;
  }

  get(key: string): string | null {
    return this.strings.get(key) ?? null;
  }

  set(key: string, value: string, ttl?: number): void {
    this.strings.set(key, value);
    if (ttl !== undefined) this.ttls.set(key, ttl);
  }

  hget(key: string, field: string): string | null {
    return this.hashes.get(key)?.get(field) ?? null;
  }

  hset(key: string, field: string, value: string): void {
    const hash = this.hashes.get(key) ?? new Map<string, string>();
    hash.set(field, value);
    this.hashes.set(key, hash);
  }

  hdel(key: string, field: string): void {
    this.hashes.get(key)?.delete(field);
  }

  del(key: string): number {
    const had = this.strings.delete(key) || this.hashes.delete(key);
    this.ttls.delete(key);
    return had ? 1 : 0;
  }

  flat(key: string): string[] {
    return [...(this.hashes.get(key) ?? new Map<string, string>())].flat();
  }

  /** The EVAL calls of one script, as [keys..., args...]. */
  evals(script: string): string[][] {
    return this.calls
      .filter((call) => call[0] === "EVAL" && call[1] === script)
      .map((c) => c.slice(3));
  }

  private run(call: string[]): unknown {
    const [name = "", ...rest] = call;
    switch (name.toUpperCase()) {
      case "GET":
        return this.get(rest[0] ?? "");
      case "SET": {
        const [key = "", value = "", ...options] = rest;
        const nx = options.includes("NX");
        if (nx && (this.strings.has(key) || this.hashes.has(key))) return null;
        const ex = options.indexOf("EX");
        this.set(key, value, ex >= 0 ? Number(options[ex + 1]) : undefined);
        return "OK";
      }
      case "DEL":
        return rest.reduce((sum, key) => sum + this.del(key), 0);
      case "EXISTS":
        return rest.filter((key) => this.strings.has(key) || this.hashes.has(key)).length;
      case "HGET":
        return this.hget(rest[0] ?? "", rest[1] ?? "");
      case "HSET": {
        const [key = "", ...pairs] = rest;
        for (let i = 0; i + 1 < pairs.length; i += 2)
          this.hset(key, pairs[i] ?? "", pairs[i + 1] ?? "");
        return pairs.length / 2;
      }
      case "HGETALL":
        return this.flat(rest[0] ?? "");
      case "EVAL": {
        const [script = "", count = "0", ...more] = rest;
        this.beforeEval?.(script);
        const keys = more.slice(0, Number(count));
        const argv = more.slice(Number(count));
        return this.evalScript(script, keys, argv);
      }
      default:
        throw new RedisError(`Redis: unknown command ${name}`);
    }
  }

  private evalScript(script: string, keys: string[], argv: string[]): unknown {
    const [k1 = "", k2 = "", k3 = "", k4 = "", k5 = "", k6 = ""] = keys;
    const [a1 = "", a2 = "", a3 = ""] = argv;
    if (script === ORDER_SCRIPT) {
      this.hset(k1, a1, a2);
      this.hset(k2, a1, a3);
      return this.get(k3) ?? "";
    }
    if (script === REPORT_SCRIPT) {
      this.hset(k1, a1, a2);
      this.hset(k2, a1, a3);
      return 1;
    }
    if (script === FORGET_SCRIPT) {
      if (this.hget(k2, a1) !== a2) return 0;
      for (const key of keys) this.hdel(key, a1);
      return 1;
    }
    if (script === STOP_SCRIPT) {
      if (a3 !== "1") {
        for (const [field, value] of this.hashes.get(k1) ?? []) {
          if (this.hget(k2, field) !== value) return 0;
        }
        const holder = this.get(k3);
        if (holder !== null && holder !== a1) return 0;
      }
      this.set(k3, a1, Number(a2));
      this.del(k4);
      return 1;
    }
    if (script === RELEASE_FENCE_SCRIPT) {
      if (this.get(k1) !== a1) return 0;
      return this.del(k1);
    }
    if (script === POLL_SCRIPT) {
      if (a1 !== "") this.set(k5, a1, 30);
      let code = "";
      if (a2 !== "") {
        const value = this.get(k4);
        const prefix = `${a2} `;
        if (value?.startsWith(prefix)) {
          code = value.slice(prefix.length);
          this.del(k4);
        }
      }
      return [this.flat(k1), this.flat(k2), this.get(k3) ?? "", code, this.get(k6) ?? ""];
    }
    throw new RedisError("Redis: unknown script");
  }
}

export interface FakeUnit {
  args: string[];
  /** FACTORY_TURN as given to systemd-run. */
  turn: Record<string, unknown>;
  /** The env file as it was when the unit started. */
  env: string;
  /** The session's state file as it was when the unit started, or null when there was none. */
  state: string | null;
}

/** systemd, nft, mkdir, npm and the harness's status command, behind one Exec. */
export class FakeHost {
  units = new Map<string, FakeUnit>();
  calls: { file: string; args: string[]; options: ExecOptions }[] = [];
  killed: string[] = [];
  guard = true;
  npmFails = false;
  /** The next this many systemd-run calls fail. */
  runFails = 0;
  poweroffCode = 0;
  poweredOff = 0;
  /** What the harness's status command says. */
  loggedIn = false;
  private readonly fs: FakeFs;

  constructor(fs: FakeFs) {
    this.fs = fs;
  }

  /** A runner unit that ends on its own. */
  end(sessionId: string): void {
    this.units.delete(sessionId);
  }

  /** The commands run with this program, as argument lists. */
  ran(file: string): string[][] {
    return this.calls.filter((call) => call.file === file).map((call) => call.args);
  }

  exec: Exec = async (file, args, options = {}) => {
    this.calls.push({ file, args: [...args], options });
    return this.answer(file, [...args], options);
  };

  private async answer(file: string, args: string[], options: ExecOptions): Promise<ExecResult> {
    const ok = (stdout = ""): ExecResult => ({ code: 0, stdout, stderr: "" });
    const exit = (code: number, stdout = ""): ExecResult => ({ code, stdout, stderr: "" });
    const sessionOf = (unit: string) => /^factory-runner-(.+)\.service$/.exec(unit)?.[1] ?? "";
    if (file === "systemctl") {
      const [verb, ...rest] = args;
      if (verb === "list-units") {
        return ok(
          [...this.units.keys()]
            .map(
              (s) => `factory-runner-${s}.service loaded active running /opt/factory/node/bin/node`,
            )
            .join("\n"),
        );
      }
      if (verb === "kill") {
        const session = sessionOf(rest[1] ?? "");
        if (!this.units.has(session)) return exit(1);
        this.killed.push(session);
        this.units.delete(session);
        return ok();
      }
      if (verb === "is-active") {
        return this.units.has(sessionOf(rest[0] ?? "")) ? ok("active\n") : exit(3, "inactive\n");
      }
      if (verb === "reset-failed") return ok();
      if (verb === "poweroff") {
        this.poweredOff += 1;
        return exit(this.poweroffCode);
      }
    }
    if (file === "systemd-run") {
      const session = sessionOf((args[0] ?? "").replace(/^--unit=/, ""));
      if (this.runFails > 0) {
        this.runFails -= 1;
        return exit(1);
      }
      if (this.units.has(session)) return exit(1);
      const envFile = args[args.indexOf("-p") + 1]?.replace(/^EnvironmentFile=/, "") ?? "";
      const turn = args.find((arg) => arg.startsWith("--setenv=FACTORY_TURN="));
      this.units.set(session, {
        args,
        turn: JSON.parse(turn?.slice("--setenv=FACTORY_TURN=".length) ?? "{}") as Record<
          string,
          unknown
        >,
        env: await this.fs.readFile(envFile),
        state: await this.fs.readFile(statePath(session)).catch(() => null),
      });
      return ok();
    }
    if (file === "nft") return exit(this.guard ? 0 : 1);
    if (file === "mkdir") {
      await this.fs.mkdir(args[args.length - 1] ?? "");
      return ok();
    }
    if (file.endsWith("/npm")) {
      if (this.npmFails) return exit(1);
      this.fs.put(
        `${options.cwd}/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude`,
        "binary",
      );
      return ok();
    }
    if (file.endsWith("/claude") && args.join(" ") === "auth status") {
      return this.loggedIn
        ? ok(
            JSON.stringify({
              loggedIn: true,
              authMethod: "claude.ai",
              subscriptionType: "max",
              email: "person@example.com",
              loginExpiresAt: "2027-01-20T00:00:00.000Z",
            }),
          )
        : exit(1, JSON.stringify({ loggedIn: false, authMethod: "none", loginExpiresAt: null }));
    }
    return exit(127);
  }
}

export class FakeChild implements ChildLike {
  written: string[] = [];
  killed = false;
  readonly file: string;
  readonly args: readonly string[];
  readonly options: Parameters<SpawnAs>[2];
  private stdout: ((text: string) => void)[] = [];
  private exits: ((code: number | null) => void)[] = [];
  private errors: ((error: Error) => void)[] = [];

  constructor(file: string, args: readonly string[], options: Parameters<SpawnAs>[2]) {
    this.file = file;
    this.args = args;
    this.options = options;
  }

  onStdout(listener: (text: string) => void): void {
    this.stdout.push(listener);
  }

  onExit(listener: (code: number | null) => void): void {
    this.exits.push(listener);
  }

  onError(listener: (error: Error) => void): void {
    this.errors.push(listener);
  }

  write(text: string): void {
    this.written.push(text);
  }

  kill(): void {
    this.killed = true;
    this.exit(null);
  }

  print(text: string): void {
    for (const listener of this.stdout) listener(text);
  }

  exit(code: number | null): void {
    for (const listener of this.exits) listener(code);
  }

  fail(): void {
    for (const listener of this.errors) listener(new Error("spawn ENOENT"));
  }
}

/** The stdout of `claude auth login --claudeai` seen on 2026-12-15, with the URL's query made up. */
export const SIGN_IN_URL = "https://claude.ai/oauth/authorize?z-code=true&client_id=abc&state=xyz";
export const SIGN_IN_STDOUT = [
  "Opening browser to sign in…\n",
  "If the browser didn't open, visit:\n",
  `${SIGN_IN_URL}\n`,
  "Paste code here if prompted >",
];

/** Lets pending promise callbacks run. */
export function flushPromises(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
