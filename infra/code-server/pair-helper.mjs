#!/usr/bin/env node
// The helper: the small program on each code server that Factory talks to. It listens on
// 127.0.0.1:3774, and Caddy serves it at https://<vm-ip>/__factory/*. Node built-ins only.
// factory-pair.service runs it as the user factory, with the same T3CODE_HOME as the T3 server.
// See README.md.
//
// Everything is JSON. Every route but health needs "Authorization: Bearer <secret>", where
// sha256(secret) equals the instance metadata value factory-pair-secret-sha256 (hex).
//
//   GET  /__factory/health                   {ok, server, ref, commit, setup}; no secret needed
//   POST /__factory/pair                     {token, expiresAt}: a one-time T3 pairing token
//   GET  /__factory/state                    the sign-ins and the projects
//   POST /__factory/accounts/<kind>/login    starts a sign-in; kind is github, claude or codex
//   POST /__factory/accounts/claude/code     hands the code the person pasted to Claude's sign-in
//   POST /__factory/accounts/<kind>/cancel   stops a waiting sign-in
//   POST /__factory/accounts/<kind>/logout   signs the tool out
//   GET  /__factory/github/repos             the person's GitHub repos
//   POST /__factory/projects                 clones a repo and adds it to T3 Code
//   POST /__factory/projects/dismiss         forgets a failed clone
//   Anything else                            404
//
// Static imports only: at boot the checkout changes under a running helper.
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

import { createAccounts } from "./helper/accounts.mjs";
import { config } from "./helper/config.mjs";
import { HelperError } from "./helper/errors.mjs";
import { isClaudeCode, jsonObject, MAX_BODY_BYTES, pairLabel } from "./helper/input.mjs";
import { createProjects } from "./helper/projects.mjs";
import { stopAll } from "./helper/run.mjs";
import { KINDS, openStore } from "./helper/store.mjs";
import { createT3 } from "./helper/t3.mjs";

// The log is the journal, which more people can read than the server's secrets. So it gets
// fixed lines only: never a code, a link, a token, a tool's output or a command line.
const log = (line) => console.log(line);

const store = openStore(config, log);
const t3 = createT3(config);
const accounts = createAccounts(config, store, log);
const projects = createProjects(config, store, t3, log);

function send(res, status, body, close = false) {
  if (res.headersSent || res.destroyed) return;
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    "cache-control": "no-store",
    // After a body that was too large: the rest of it is not read, so the connection ends here.
    ...(close ? { connection: "close" } : {}),
  });
  res.end(data);
}

// Read on every request, so Factory can rotate the secret without a restart.
async function expectedSecretHash() {
  const response = await fetch(config.secretHashUrl, {
    headers: { "Metadata-Flavor": "Google" },
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return undefined;
  const hex = (await response.text()).trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, "hex") : undefined;
}

function secretMatches(header, expected) {
  const match = /^Bearer[ ]+(\S+)[ ]*$/i.exec(header ?? "");
  // Hash first: both sides are 32 bytes, so the comparison takes the same time for any input.
  const presented = createHash("sha256")
    .update(match?.[1] ?? "")
    .digest();
  return timingSafeEqual(presented, expected) && match !== null;
}

// Rejects with tooLarge when the body is over 4 KB, without keeping the rest of it.
function readBody(req, tooLarge) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"]) > MAX_BODY_BYTES) {
      // Dropped as it arrives: the answer goes out at once, and nothing piles up unread.
      req.resume();
      reject(tooLarge);
      return;
    }
    const chunks = [];
    let size = 0;
    const onData = (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.off("data", onData);
        reject(tooLarge);
        return;
      }
      chunks.push(chunk);
    };
    req.on("data", onData);
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function source() {
  try {
    return JSON.parse(await readFile(config.sourceFile, "utf8"));
  } catch {
    return {};
  }
}

const ROUTES = new Map([
  ["GET /__factory/health", { name: "health" }],
  ["POST /__factory/pair", { name: "pair" }],
  ["GET /__factory/state", { name: "state" }],
  ["POST /__factory/accounts/claude/code", { name: "code" }],
  ["GET /__factory/github/repos", { name: "repos" }],
  ["POST /__factory/projects", { name: "projects" }],
  ["POST /__factory/projects/dismiss", { name: "dismiss" }],
]);
for (const kind of KINDS) {
  for (const name of ["login", "cancel", "logout"]) {
    ROUTES.set(`POST /__factory/accounts/${kind}/${name}`, { name, kind });
  }
}

// POST /__factory/pair answers as it always has, error texts included.
async function pair(req, res) {
  const tooLarge = new HelperError(413, "body too large");
  let body;
  try {
    body = await readBody(req, tooLarge);
  } catch (error) {
    if (error !== tooLarge) throw error;
    return send(res, 413, { error: "body too large" }, true);
  }
  const { label, error } = pairLabel(body);
  if (error !== undefined) return send(res, 400, { error });
  let pairing;
  try {
    pairing = await t3.createPairing(label);
  } catch {
    log("pair: T3 gave no pairing token");
    return send(res, 500, { error: "internal_error" });
  }
  log(`pair: issued a pairing token (${label})`);
  return send(res, 200, pairing);
}

async function state() {
  const [environmentId, accountViews, listed] = await Promise.all([
    t3.environmentId(),
    accounts.views(),
    projects.list(),
  ]);
  return {
    environmentId,
    accounts: accountViews,
    projects: listed.projects,
    projectsError: listed.error,
  };
}

async function handle(req, res) {
  const path = (req.url ?? "").split("?", 1)[0];
  const route = ROUTES.get(`${req.method} ${path}`);
  if (route === undefined) return send(res, 404, { error: "not_found" });

  if (route.name === "health") {
    const [server, from] = await Promise.all([t3.answers(), source()]);
    return send(res, 200, {
      ok: true,
      server,
      ref: from.ref ?? null,
      commit: from.commit ?? null,
      // True once this boot's setup.sh has finished: it writes the file as its last step.
      setup: existsSync(config.readyFile),
    });
  }

  const expected = await expectedSecretHash().catch(() => undefined);
  if (expected === undefined) return send(res, 503, { error: "pairing_not_configured" });
  // Not logged: anyone on the internet can send such a request, as often as they like.
  if (!secretMatches(req.headers.authorization, expected)) {
    return send(res, 401, { error: "unauthorized" });
  }
  if (route.name === "pair") return pair(req, res);

  const invalid = new HelperError(400, "invalid_request");
  let body = {};
  if (req.method === "POST") {
    try {
      body = jsonObject(await readBody(req, invalid));
    } catch (error) {
      if (error !== invalid) throw error;
      return send(res, 400, { error: "invalid_request" }, true);
    }
    if (body === null) throw invalid;
  }

  switch (route.name) {
    case "state":
      return send(res, 200, await state());
    case "login":
      return send(res, 200, { account: await accounts.login(route.kind) });
    case "cancel":
      return send(res, 200, { account: await accounts.cancel(route.kind) });
    case "logout":
      return send(res, 200, { account: await accounts.logout(route.kind) });
    case "code":
      if (typeof body.id !== "string") throw invalid;
      // A badly shaped code never reaches the tool, so the sign-in keeps waiting.
      if (!isClaudeCode(body.code)) throw new HelperError(400, "invalid_code");
      return send(res, 200, { account: await accounts.code(body.id, body.code) });
    case "repos":
      return send(res, 200, await accounts.repos());
    case "projects":
      return send(res, 200, { project: await projects.add(body.repo) });
    case "dismiss":
      return send(res, 200, await projects.dismiss(body.repo));
    default:
      return send(res, 404, { error: "not_found" });
  }
}

// For the log: what kind of error it was and where, never its text. A message can quote a
// request body or a tool's output.
function describe(error) {
  const name = /^[A-Za-z]{1,40}$/.test(error?.name ?? "") ? error.name : "Error";
  const code = /^[A-Z0-9_]{1,40}$/.test(error?.code ?? "") ? ` ${error.code}` : "";
  const frame = String(error?.stack ?? "")
    .split("\n")
    .find((line) => line.trimStart().startsWith("at "));
  const where = /([^/\\()\s]+:\d+:\d+)\)?$/.exec(frame ?? "")?.[1];
  return `${name}${code}${where === undefined ? "" : ` at ${where}`}`;
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (error instanceof HelperError) return send(res, error.status, { error: error.code });
    log(`request failed: ${describe(error)}`);
    return send(res, 500, { error: "failed" });
  });
});
server.headersTimeout = 10_000;
server.requestTimeout = 90_000;

// A stray rejection must not take the waiting sign-ins and the running clones down with it.
process.on("unhandledRejection", (error) => log(`unhandled rejection: ${describe(error)}`));

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
    // Sign-in tools and clones end with the helper. The next helper reports them as stopped.
    stopAll(config.limits.killGraceMs).then(() => process.exit(0));
  });
}

await projects.start();
accounts.start();
// The first read of T3's list issues the token, which takes a second or two: do it now.
t3.projects().catch(() => {});
server.listen(config.port, config.host, () => {
  log(`factory helper on http://${config.host}:${server.address().port}`);
});
