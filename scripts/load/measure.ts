// Measures the load-test board `load` on the dev site (docs/plans/board/12-completeness.md#the-quality-bar):
//   node scripts/load/measure.ts search --via rpc|api [--runs 100] [--q <query>]... --out <file>
//   node scripts/load/measure.ts thread --via api|rpc [--runs 100] [--n <thread>] --out <file>
//   node scripts/load/measure.ts flood --surface api|mcp [--requests 1000] [--seconds 10] --out <file>
//
// search and thread time each try after one warm-up and read the server time from the answer's
// Server-Timing header (app;dur=<ms>). flood sends many requests with one load-test token and
// records when the rate limit answers 429, while a second token and a signed-in person keep
// working. Token calls take the seeded tokens from .envs/load-test.json (made by
// `pnpm --filter @birdwatch/factory-backend run load-board seed`) and rotate through them, so no
// limit that is not being tested is hit. rpc calls sign in as ADMIN_EMAIL (or QA_EMAIL with
// --as qa) from .envs/.env.dev. Tokens, passwords and cookies are never printed or
// written: the JSON at --out (a scratchpad path) holds only timings, statuses and counts.
// --base must be the dev site, FACTORY_URL in .envs/.env.dev; every other address is
// refused before any token or password is read. Run one load script at a time on the shared dev site.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BOARD = "load";
// The worst cases too: the most common seeded words, and the two-letter prefixes Mod+K sends
// while you type (asYouType), which match a large share of the board.
const DEFAULT_QUERIES = [
  "quasar",
  "deploy failed",
  "deploy",
  "failed",
  "release review",
  "merge",
  "the",
  "to of",
  "de*",
  "th*",
  "re*",
];

const USAGE = `Usage: node scripts/load/measure.ts <search|thread|flood> --out <file> [options]
  search: --via rpc|api (rpc) --runs <n> (100) --q <query>...
  thread: --via api|rpc (api) --runs <n> (100) --n <thread number> (the long thread)
  flood:  --surface api|mcp (api) --requests <n> (1000) --seconds <s> (10)
  all:    --base <url> (https://dev.factory.birdwatch.com) --as admin|qa (admin)`;

const { positionals, values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  allowPositionals: true,
  options: {
    out: { type: "string" },
    base: { type: "string", default: "https://dev.factory.birdwatch.com" },
    via: { type: "string" },
    surface: { type: "string", default: "api" },
    runs: { type: "string", default: "100" },
    q: { type: "string", multiple: true },
    n: { type: "string" },
    requests: { type: "string", default: "1000" },
    seconds: { type: "string", default: "10" },
    as: { type: "string", default: "admin" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const command = positionals[0];
if (!command || !["search", "thread", "flood"].includes(command) || !values.out) fail(USAGE);
const out = values.out;

/** The dev site's origin from FACTORY_URL in .envs/.env.dev: the only allowed --base. */
function devOrigin(): string {
  const path = `${ROOT}.envs/.env.dev`;
  if (!existsSync(path)) fail("No .envs/.env.dev: measure.ts cannot tell the dev site.");
  const env = parseEnv(readFileSync(path, "utf8"));
  // The origin with any trailing dot dropped from the host name, so `factory.birdwatch.com.`
  // compares equal to `factory.birdwatch.com`.
  const origin = (url: string | undefined) => {
    try {
      if (!url) return null;
      const parsed = new URL(url);
      parsed.hostname = parsed.hostname.replace(/\.$/, "");
      return parsed.origin;
    } catch {
      return null;
    }
  };
  const dev = origin(env.FACTORY_URL);
  if (!dev) fail("FACTORY_URL is missing or not a URL in .envs/.env.dev.");
  const productionPath = `${ROOT}.envs/.env.production`;
  if (!existsSync(productionPath)) {
    fail(
      "No .envs/.env.production: measure.ts cannot check the production site. It refuses to run.",
    );
  }
  const production = parseEnv(readFileSync(productionPath, "utf8"));
  const productionOrigins = [origin(production.FACTORY_URL), origin(production.SITE_URL)].filter(
    (value) => value !== null,
  );
  if (productionOrigins.length === 0) {
    fail(
      "FACTORY_URL is missing from .envs/.env.production, so measure.ts cannot check the dev address is not production. It refuses to run.",
    );
  }
  const host = new URL(dev).hostname;
  if (
    productionOrigins.includes(dev) ||
    host === "factory.birdwatch.com" ||
    (host.endsWith(".factory.birdwatch.com") && !host.startsWith("dev."))
  ) {
    fail(
      "FACTORY_URL in .envs/.env.dev names the production site. measure.ts never runs against production.",
    );
  }
  return dev;
}

// An allow-list, checked before any token or password is read: only the dev site.
let base: string;
try {
  base = new URL(values.base).origin;
} catch {
  fail("--base is not a URL.");
}
if (base !== devOrigin()) {
  fail("measure.ts runs only against the dev site (FACTORY_URL in .envs/.env.dev).");
}

type Seeded = {
  facts: { longThread: { n: number } };
  tokens: Array<{ handle: string; profile: string | null; token: string }>;
};

function seeded(): Seeded {
  const path = `${ROOT}.envs/load-test.json`;
  if (!existsSync(path)) fail("No .envs/load-test.json: seed the load-test board first.");
  return JSON.parse(readFileSync(path, "utf8")) as Seeded;
}

function count(name: "runs" | "requests" | "seconds"): number {
  const value = Number(values[name]);
  if (!Number.isInteger(value) || value < 1) fail(`--${name} is a whole number above 0.`);
  return value;
}

/** The app entry of a Server-Timing header, in milliseconds, or null. */
function serverMs(response: Response): number | null {
  const header = response.headers.get("server-timing") ?? "";
  const match = /(?:^|,)\s*app;dur=([\d.]+)/.exec(header);
  return match ? Number(match[1]) : null;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
}

function stats(values: Array<number | null>) {
  const sorted = values.filter((v): v is number => v !== null).toSorted((a, b) => a - b);
  return {
    count: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted.at(-1) ?? null,
  };
}

// ---------- calls ----------

let next = 0;
/** The next seeded token in turn, so no single token reaches a limit. */
function rotated(tokens: Seeded["tokens"]): Seeded["tokens"][number] {
  const token = tokens[next++ % tokens.length];
  if (!token) fail("No tokens in .envs/load-test.json.");
  return token;
}

function apiHeaders(token: Seeded["tokens"][number]): Headers {
  const headers = new Headers({
    authorization: `Bearer ${token.token}`,
    accept: "application/json",
  });
  if (token.profile) headers.set("x-board-profile", token.profile);
  return headers;
}

/** Signs in with the dev account's email and password and returns the session's cookie header. */
async function signIn(): Promise<string> {
  const env = parseEnv(readFileSync(`${ROOT}.envs/.env.dev`, "utf8"));
  const who = values.as === "qa" ? "QA" : "ADMIN";
  const email = env[`${who}_EMAIL`];
  const password = env[`${who}_PASSWORD`];
  if (!email || !password) fail(`${who}_EMAIL and ${who}_PASSWORD are not in .envs/.env.dev.`);
  const response = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) fail(`Signing in failed with status ${response.status}.`);
  const cookie = response.headers
    .getSetCookie()
    .map((c) => c.split(";", 1)[0])
    .join("; ");
  if (!cookie) fail("Signing in set no cookie.");
  return cookie;
}

async function rpc(cookie: string, name: string, args: unknown): Promise<Response> {
  return await fetch(`${base}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ kind: "query", name, args, origin: null }),
  });
}

type Try = { i: number; label: string; status: number; ms: number; serverMs: number | null };

/** One warm-up call, then `runs` timed calls in a row. */
async function timed(
  runs: number,
  call: (i: number) => Promise<{ label: string; response: Response }>,
) {
  await (await call(-1)).response.arrayBuffer();
  const tries: Try[] = [];
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    const { label, response } = await call(i);
    await response.arrayBuffer();
    tries.push({
      i,
      label,
      status: response.status,
      ms: Math.round(performance.now() - started),
      serverMs: serverMs(response),
    });
  }
  return tries;
}

function summary(tries: Try[], standardMs: number) {
  const ok = tries.filter((t) => t.status === 200);
  return {
    tries: tries.length,
    ok: ok.length,
    statuses: Object.fromEntries(
      [...new Set(tries.map((t) => t.status))].map((s) => [
        s,
        tries.filter((t) => t.status === s).length,
      ]),
    ),
    server: stats(ok.map((t) => t.serverMs)),
    roundTrip: stats(ok.map((t) => t.ms)),
    standardMs,
    serverUnderStandard: ok.filter((t) => t.serverMs !== null && t.serverMs < standardMs).length,
  };
}

// ---------- commands ----------

async function search() {
  const via = values.via ?? "rpc";
  const queries = values.q?.length ? values.q : DEFAULT_QUERIES;
  const runs = count("runs");
  let call: (i: number) => Promise<{ label: string; response: Response }>;
  if (via === "rpc") {
    const cookie = await signIn();
    call = async (i) => {
      const q = queries[Math.max(0, i) % queries.length]!;
      return { label: q, response: await rpc(cookie, "board.search", { board: BOARD, q }) };
    };
  } else if (via === "api") {
    const { tokens } = seeded();
    call = async (i) => {
      const q = queries[Math.max(0, i) % queries.length]!;
      const url = `${base}/api/v1/boards/${BOARD}/search?q=${encodeURIComponent(q)}`;
      return { label: q, response: await fetch(url, { headers: apiHeaders(rotated(tokens)) }) };
    };
  } else fail("--via is rpc or api.");
  const tries = await timed(runs, call);
  return { via, queries, summary: summary(tries, 300), tries };
}

async function thread() {
  const via = values.via ?? "api";
  const { facts, tokens } = seeded();
  const n = values.n ? Number(values.n) : facts.longThread.n;
  const runs = count("runs");
  let call: (i: number) => Promise<{ label: string; response: Response }>;
  if (via === "api") {
    call = async () => ({
      label: `#${n}`,
      response: await fetch(`${base}/api/v1/boards/${BOARD}/threads/${n}`, {
        headers: apiHeaders(rotated(tokens)),
      }),
    });
  } else if (via === "rpc") {
    const cookie = await signIn();
    call = async () => ({
      label: `#${n}`,
      response: await rpc(cookie, "board.thread", { board: BOARD, id: String(n) }),
    });
  } else fail("--via is api or rpc.");
  const tries = await timed(runs, call);
  return { via, thread: n, summary: summary(tries, 1000), tries };
}

type Sent = {
  i: number;
  at: number;
  status: number;
  limited: boolean;
  retryAfter: string | null;
  serverMs: number | null;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends one call and notes whether the rate limit refused it. */
async function send(i: number, started: number, request: () => Promise<Response>): Promise<Sent> {
  const at = Math.round(performance.now() - started);
  try {
    const response = await request();
    const body = await response.text();
    return {
      i,
      at,
      status: response.status,
      limited: response.status === 429 || body.includes("rate_limited"),
      retryAfter: response.headers.get("retry-after"),
      serverMs: serverMs(response),
    };
  } catch {
    return { i, at, status: 0, limited: false, retryAfter: null, serverMs: null };
  }
}

async function flood() {
  const surface = values.surface;
  if (surface !== "api" && surface !== "mcp") fail("--surface is api or mcp.");
  const { tokens } = seeded();
  const [main, control] = tokens;
  if (!main || !control) fail("The flood needs two tokens in .envs/load-test.json.");
  const requests = count("requests");
  const seconds = count("seconds");
  const call = (token: Seeded["tokens"][number], i: number) => () => {
    if (surface === "api") {
      return fetch(`${base}/api/v1/boards/${BOARD}/threads?channel=general&limit=1`, {
        headers: apiHeaders(token),
      });
    }
    const headers = apiHeaders(token);
    headers.set("accept", "application/json, text/event-stream");
    headers.set("content-type", "application/json");
    return fetch(`${base}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: i,
        method: "tools/call",
        params: { name: "list_threads", arguments: { board: BOARD, channel: "general", limit: 1 } },
      }),
    });
  };
  const cookie = await signIn().catch(() => null);
  const started = performance.now();
  const flooded: Array<Promise<Sent>> = [];
  const controlled: Array<Promise<Sent>> = [];
  const people: Array<Promise<Sent>> = [];
  const interval = (seconds * 1000) / requests;
  for (let i = 0; i < requests; i++) {
    const wait = started + i * interval - performance.now();
    if (wait > 0) await sleep(wait);
    flooded.push(send(i, started, call(main, i)));
    // A second token every half second, and the signed-in person every second.
    if (i % Math.max(1, Math.round(500 / interval)) === 0) {
      controlled.push(send(i, started, call(control, i)));
    }
    if (cookie && i % Math.max(1, Math.round(1000 / interval)) === 0) {
      people.push(send(i, started, () => rpc(cookie, "board.me", {})));
    }
  }
  const main_ = await Promise.all(flooded);
  const second = await Promise.all(controlled);
  const person = await Promise.all(people);
  const firstLimited = main_.find((s) => s.limited);
  const tally = (list: Sent[]) =>
    Object.fromEntries(
      [...new Set(list.map((s) => s.status))].map((s) => [
        s,
        list.filter((x) => x.status === s).length,
      ]),
    );
  return {
    surface,
    requests,
    seconds,
    summary: {
      flooded: { statuses: tally(main_), limited: main_.filter((s) => s.limited).length },
      firstLimited: firstLimited ? { i: firstLimited.i, atMs: firstLimited.at } : null,
      retryAfter: [...new Set(main_.map((s) => s.retryAfter).filter((r) => r !== null))],
      secondToken: { statuses: tally(second), limited: second.filter((s) => s.limited).length },
      signedIn: cookie
        ? { statuses: tally(person), limited: person.filter((s) => s.limited).length }
        : "skipped: no dev account settings",
    },
    flooded: main_,
    secondToken: second,
    signedIn: person,
  };
}

const result =
  command === "search" ? await search() : command === "thread" ? await thread() : await flood();
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `${JSON.stringify({ command, base, board: BOARD, at: new Date().toISOString(), ...result }, null, 2)}\n`,
);
console.log(JSON.stringify({ command, out, summary: result.summary }, null, 2));
