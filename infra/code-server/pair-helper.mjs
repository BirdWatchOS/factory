#!/usr/bin/env node
// Factory pairing helper: a small HTTP service on 127.0.0.1:3774 that Caddy serves at
// https://<vm-ip>/__factory/*. No dependencies. factory-pair.service runs it as the user factory,
// with the same T3CODE_HOME as the T3 server. See README.md.
//
//   GET  /__factory/health  200 {ok: true, server, ref, commit}; server: the T3 server answers.
//   POST /__factory/pair    200 {token, expiresAt}: a one-time T3 pairing token (10 minutes).
//                           Needs "Authorization: Bearer <secret>", where sha256(secret) equals the
//                           instance metadata value factory-pair-secret-sha256 (hex). Optional
//                           JSON body {label}. Wrong or missing secret: 401.
//   Anything else           404.
import { execFile } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const HOST = "127.0.0.1";
const PORT = 3774;
const T3_URL = "http://127.0.0.1:3773";
const T3_ENTRY = "/opt/factory/code/apps/server/dist/bin.mjs";
const SOURCE_FILE = "/var/lib/factory-code/source.json";
const SECRET_HASH_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/attributes/factory-pair-secret-sha256";
const PAIRING_TTL = "10m";
const MAX_BODY_BYTES = 4096;
const DEFAULT_LABEL = "Factory";

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    "cache-control": "no-store",
  });
  res.end(data);
}

// Read on every request, so Factory can rotate the secret without a restart.
async function expectedSecretHash() {
  const response = await fetch(SECRET_HASH_URL, {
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function labelFrom(body) {
  if (body.trim() === "") return DEFAULT_LABEL;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw Object.assign(new Error("invalid JSON"), { status: 400 });
  }
  const label = parsed?.label;
  if (label === undefined || label === null) return DEFAULT_LABEL;
  if (typeof label !== "string") {
    throw Object.assign(new Error("label must be a string"), { status: 400 });
  }
  // Printable text only, at most 64 characters.
  const clean = label
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 64);
  return clean === "" ? DEFAULT_LABEL : clean;
}

// T3's own CLI writes the pairing token into the T3 home (code/apps/server/src/cli/auth.ts);
// its --json shape is in code/apps/server/src/cliAuthFormat.ts.
function createPairing(label) {
  const args = [T3_ENTRY, "auth", "pairing", "create", "--json", "--ttl", PAIRING_TTL];
  args.push("--label", label);
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      args,
      { timeout: 60_000, maxBuffer: 1 << 20 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`t3 auth pairing create failed: ${error.message}\n${stderr}`));
          return;
        }
        try {
          const json = JSON.parse(stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1));
          if (typeof json.credential !== "string" || typeof json.expiresAt !== "string") {
            throw new Error("no credential in the output");
          }
          resolve({ id: json.id, token: json.credential, expiresAt: json.expiresAt });
        } catch (parseError) {
          reject(new Error(`could not read t3 auth pairing create output: ${parseError.message}`));
        }
      },
    );
  });
}

async function t3ServerAnswers() {
  try {
    const response = await fetch(`${T3_URL}/.well-known/t3/environment`, {
      signal: AbortSignal.timeout(2000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function source() {
  try {
    return JSON.parse(await readFile(SOURCE_FILE, "utf8"));
  } catch {
    return {};
  }
}

async function handle(req, res) {
  const path = (req.url ?? "").split("?", 1)[0];
  if (path === "/__factory/health" && req.method === "GET") {
    const [server, from] = await Promise.all([t3ServerAnswers(), source()]);
    return send(res, 200, { ok: true, server, ref: from.ref ?? null, commit: from.commit ?? null });
  }
  if (path === "/__factory/pair" && req.method === "POST") {
    const expected = await expectedSecretHash().catch(() => undefined);
    if (expected === undefined) return send(res, 503, { error: "pairing_not_configured" });
    if (!secretMatches(req.headers.authorization, expected)) {
      console.log("pair: refused a request with a wrong or missing secret");
      return send(res, 401, { error: "unauthorized" });
    }
    const label = labelFrom(await readBody(req));
    const pairing = await createPairing(label);
    console.log(
      `pair: issued pairing token ${pairing.id} (${label}), expires ${pairing.expiresAt}`,
    );
    return send(res, 200, { token: pairing.token, expiresAt: pairing.expiresAt });
  }
  return send(res, 404, { error: "not_found" });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    const status = error.status ?? 500;
    if (status === 500) console.error(`${req.method} ${req.url}: ${error.message}`);
    if (!res.headersSent)
      send(res, status, { error: status === 500 ? "internal_error" : error.message });
  });
});
server.headersTimeout = 10_000;
server.requestTimeout = 90_000;
server.listen(PORT, HOST, () => console.log(`factory pairing helper on http://${HOST}:${PORT}`));
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => server.close(() => process.exit(0)));
