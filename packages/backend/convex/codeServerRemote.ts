"use node";
// What a server's card on the Servers page reads and does on the server itself
// (docs/code/servers.md): pairing, sign-ins and projects. Every action asks the helper, the small
// program on the server that Caddy serves at https://<ip>/__factory/*, and returns its answer
// cleaned (lib/codeServerRemote.ts). Only the server's own owner may call them. Factory keeps none
// of it: no token, no code, and no copy of a server's sign-ins or projects.
//
// This file must not import lib/gcp.ts, not even through another file: a person waits for every
// answer here, and Google's library is slow to load. On 2026-12-10, pairing from codeServersNode.ts,
// which loads it, sometimes waited about 9 s inside Convex before it called the server.
import { type Infer, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { type ActionCtx, action } from "./_generated/server";
import {
  type Account,
  type HelperOutcome,
  type Project,
  type Repos,
  accountV,
  cleanAccount,
  cleanProject,
  cleanRepos,
  cleanState,
  kindV,
  pastedCode,
  projectV,
  readOutcome,
  repoName,
  reposV,
  stateV,
} from "./lib/codeServerRemote";
import { fail, isBoardError } from "./lib/errors";
import { unseal } from "./lib/secrets";

/** How long the helper gets to answer. */
const LIMIT_MS = 10_000;
/**
 * The four account calls get longer, because the helper answers them only after the tool on the
 * server did its part: up to 20 s to print a sign-in's link, up to 30 s to take a pasted code, and
 * up to 10 s for each status or sign-out command. A pasted code takes longest when Claude's tool
 * and its status command, which is then asked twice, all hang: about 53 s. The helper also takes
 * one step per account at a time, so stopping a sign-in waits for a start that is still under way.
 */
const ACCOUNT_LIMIT_MS = 60_000;
/** How long the helper gets to make a pairing token: T3 Code's tool takes one to three seconds. */
const PAIR_LIMIT_MS = 15_000;
/** No real answer comes near this size. A larger one is not read to its end. */
const MAX_ANSWER_BYTES = 1_000_000;

/** What a call needs from a server: its address, and the sealed secret its helper checks. */
export type HelperAddress = { ip: string; pairSecretCipher: string };

/** The answer's body as text. Throws when it is larger than MAX_ANSWER_BYTES. */
async function readText(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel();
      throw new Error("The helper's answer is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Every call that sends a server's secret goes through here, so each one proves itself the same
 * way (with the secret Factory made when it created the VM, of which the VM holds only the hash)
 * and is read the same way (readOutcome). A timeout, a network error, a redirect or an answer
 * that is too large counts as unreachable. Nothing the helper sends, and nothing sent to it,
 * goes into an error text or a log line.
 */
export async function callHelper(
  server: HelperAddress,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  limitMs: number = LIMIT_MS,
): Promise<HelperOutcome> {
  let status: number;
  let text: string;
  try {
    const res = await fetch(`https://${server.ip}/__factory/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${unseal(server.pairSecretCipher)}`,
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
      // The helper never redirects, and following one would send the request somewhere else.
      redirect: "error",
      signal: AbortSignal.timeout(limitMs),
    });
    status = res.status;
    text = await readText(res);
  } catch (error) {
    // A deployment without its secrets key is not the server's fault: say so.
    if (isBoardError(error)) throw error;
    return { kind: "unreachable" };
  }
  return readOutcome(status, text);
}

/** The helper's error codes in plain sentences. Its own words never reach the person. */
const REFUSALS = new Map<string, [code: string, message: string]>([
  ["github_signed_out", ["conflict", "Sign in to GitHub first."]],
  ["invalid_repo", ["invalid_request", "A repo looks like owner/name."]],
  ["busy", ["conflict", "This server is already cloning three repos. Wait for one to finish."]],
  [
    "invalid_code",
    [
      "invalid_request",
      "That does not look like the full code. Copy all of it, including the # in the middle.",
    ],
  ],
  ["no_sign_in", ["conflict", "This sign-in is not waiting any more. Start again."]],
  ["too_many", ["conflict", "This server already has 100 projects. Remove one in T3 Code first."]],
]);

/** Fails with the sentence for a call that did not work. */
function refuse(outcome: Exclude<HelperOutcome, { kind: "ok" }>): never {
  if (outcome.kind === "old") {
    fail("conflict", "Stop this server, then start it, to turn on sign-ins and projects.");
  }
  if (outcome.kind === "unreachable") {
    fail("server_unreachable", "The server did not answer. Try again in a moment.");
  }
  const [code, message] = REFUSALS.get(outcome.code) ?? [
    "server_failed",
    "The server could not do that. Try again in a moment.",
  ];
  fail(code, message);
}

/**
 * The server's address, for its own owner. Null while the server is not ready. A board owner who
 * does not own the server is refused: a sign-in is the person's own account.
 */
async function ownServer(ctx: ActionCtx, id: Id<"codeServers">): Promise<HelperAddress | null> {
  const { server } = await ctx.runQuery(internal.codeServers.forViewer, { id, ownerOnly: true });
  const s = server as Doc<"codeServers">;
  if (s.status !== "ready" || !s.ip || !s.pairSecretCipher) return null;
  return { ip: s.ip, pairSecretCipher: s.pairSecretCipher };
}

async function readyServer(ctx: ActionCtx, id: Id<"codeServers">): Promise<HelperAddress> {
  return (await ownServer(ctx, id)) ?? fail("conflict", "The server is not ready yet.");
}

/** Calls the helper and returns its answer, or fails with a plain sentence. */
async function ask(
  server: HelperAddress,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  limitMs?: number,
): Promise<Record<string, unknown>> {
  const outcome = await callHelper(server, method, path, body, limitMs);
  if (outcome.kind !== "ok") refuse(outcome);
  return outcome.body;
}

/**
 * A one-time pairing token from the server, for the app at /code: the browser opens
 * /code/pair?host=<url>#token=<token> and T3 Code's own pairing takes it from there.
 */
export const pair = action({
  args: { id: v.id("codeServers") },
  returns: v.object({ host: v.string(), token: v.string(), label: v.string() }),
  handler: async (ctx, a): Promise<{ host: string; token: string; label: string }> => {
    const { server, handle } = await ctx.runQuery(internal.codeServers.forViewer, {
      id: a.id,
      ownerOnly: true,
    });
    const s = server as Doc<"codeServers">;
    if (s.status !== "ready" || !s.ip || !s.pairSecretCipher) {
      fail("conflict", "The server is not ready yet.");
    }
    const outcome = await callHelper(
      { ip: s.ip, pairSecretCipher: s.pairSecretCipher },
      "POST",
      "pair",
      { label: `Factory (@${handle})` },
      PAIR_LIMIT_MS,
    );
    if (outcome.kind === "unreachable")
      fail("server_unreachable", "The server did not answer. Choose Refresh in its menu.");
    if (outcome.kind !== "ok") fail("server_unreachable", "The server refused to pair.");
    const { token } = outcome.body;
    if (typeof token !== "string") fail("server_unreachable", "The server sent no pairing token.");
    return { host: `https://${s.ip}`, token, label: s.name };
  },
});

const stateResultV = v.object({
  reach: v.union(v.literal("ok"), v.literal("old"), v.literal("unreachable")),
  state: v.union(stateV, v.null()),
});

/**
 * A server's sign-ins and projects, read live from the server. It does not fail for a server
 * that is not ready or does not answer: reach is then "unreachable" and state is null. "old"
 * means the server's helper is from before sign-ins and projects, so the server needs one stop
 * and start.
 */
export const state = action({
  args: { id: v.id("codeServers") },
  returns: stateResultV,
  handler: async (ctx, a): Promise<Infer<typeof stateResultV>> => {
    const server = await ownServer(ctx, a.id);
    if (!server) return { reach: "unreachable", state: null };
    const outcome = await callHelper(server, "GET", "state");
    if (outcome.kind === "old") return { reach: "old", state: null };
    const cleaned = outcome.kind === "ok" ? cleanState(outcome.body) : null;
    return cleaned ? { reach: "ok", state: cleaned } : { reach: "unreachable", state: null };
  },
});

/**
 * Starts a sign-in, or returns the one that is already waiting. The person finishes it on the
 * provider's own site, with the link and the code in the answer.
 */
export const startSignIn = action({
  args: { id: v.id("codeServers"), kind: kindV },
  returns: accountV,
  handler: async (ctx, a): Promise<Account> => {
    const server = await readyServer(ctx, a.id);
    const answer = await ask(server, "POST", `accounts/${a.kind}/login`, {}, ACCOUNT_LIMIT_MS);
    return cleanAccount(a.kind, answer.account);
  },
});

/** Finishes a Claude Code sign-in with the code Claude showed the person. */
export const finishSignIn = action({
  args: { id: v.id("codeServers"), signInId: v.string(), code: v.string() },
  returns: accountV,
  handler: async (ctx, a): Promise<Account> => {
    const server = await readyServer(ctx, a.id);
    const code = pastedCode(a.code) ?? refuse({ kind: "failure", code: "invalid_code" });
    const answer = await ask(
      server,
      "POST",
      "accounts/claude/code",
      { id: a.signInId, code },
      ACCOUNT_LIMIT_MS,
    );
    return cleanAccount("claude", answer.account);
  },
});

/** Stops a sign-in that is waiting. */
export const cancelSignIn = action({
  args: { id: v.id("codeServers"), kind: kindV },
  returns: accountV,
  handler: async (ctx, a): Promise<Account> => {
    const server = await readyServer(ctx, a.id);
    const answer = await ask(server, "POST", `accounts/${a.kind}/cancel`, {}, ACCOUNT_LIMIT_MS);
    return cleanAccount(a.kind, answer.account);
  },
});

/** Signs the server out of one account, and stops a sign-in to it that is waiting. */
export const signOut = action({
  args: { id: v.id("codeServers"), kind: kindV },
  returns: accountV,
  handler: async (ctx, a): Promise<Account> => {
    const server = await readyServer(ctx, a.id);
    const answer = await ask(server, "POST", `accounts/${a.kind}/logout`, {}, ACCOUNT_LIMIT_MS);
    return cleanAccount(a.kind, answer.account);
  },
});

/** The repos the server's GitHub sign-in can reach, most recently pushed first, at most 300. */
export const repos = action({
  args: { id: v.id("codeServers") },
  returns: reposV,
  handler: async (ctx, a): Promise<Repos> => {
    const server = await readyServer(ctx, a.id);
    const answer = await ask(server, "GET", "github/repos");
    return cleanRepos(answer) ?? refuse({ kind: "unreachable" });
  },
});

/** Adds a project: the server clones the repo in the background and registers it in T3 Code. */
export const addProject = action({
  args: { id: v.id("codeServers"), repo: v.string() },
  returns: projectV,
  handler: async (ctx, a): Promise<Project> => {
    const server = await readyServer(ctx, a.id);
    const repo = repoName(a.repo.trim()) ?? refuse({ kind: "failure", code: "invalid_repo" });
    const answer = await ask(server, "POST", "projects", { repo });
    return cleanProject(answer.project) ?? refuse({ kind: "unreachable" });
  },
});

/** Forgets a clone that failed, so its row leaves the list. */
export const dismissProject = action({
  args: { id: v.id("codeServers"), repo: v.string() },
  returns: v.null(),
  handler: async (ctx, a): Promise<null> => {
    const server = await readyServer(ctx, a.id);
    const repo = repoName(a.repo.trim()) ?? refuse({ kind: "failure", code: "invalid_repo" });
    await ask(server, "POST", "projects/dismiss", { repo });
    return null;
  },
});
