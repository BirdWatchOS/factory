"use node";
// The work behind code servers that talks to Google Cloud or to a server (docs/code/servers.md):
// adding a cloud account, creating a VM and waiting for its setup, start, stop, delete, and
// asking a server for a one-time pairing token. Reads and writes are in codeServers.ts; the
// sign-ins and projects on a server are in codeServerRemote.ts.
import { createHash, randomBytes } from "node:crypto";

import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { type ActionCtx, action, internalAction } from "./_generated/server";
import { callHelper } from "./codeServerRemote";
import { CODE_SERVER_BOOTSTRAP } from "./lib/codeServerBootstrap";
import { fail } from "./lib/errors";
import { type GcpKey, clients, cloudMessage, isNotFound, parseKey, regionOf } from "./lib/gcp";
import { seal, unseal } from "./lib/secrets";

const FIREWALL_RULE = "factory-code-https";
const NETWORK_TAG = "factory-code";
const IMAGE = "projects/ubuntu-os-cloud/global/images/family/ubuntu-2404-lts-amd64";
const POLL_MS = 15_000;
/** Setup builds T3 Code's server on the VM; starting only boots it. */
const LIMIT_MS = { setting_up: 45 * 60_000, starting: 10 * 60_000 };
/**
 * How long after a start the VM may still show its last boot's report. The report is in the VM's
 * guest attributes, which survive a restart: an old error stays there until bootstrap.sh writes the
 * new boot's first line, about 30 s after the boot.
 */
const OLD_REPORT_MS = 90_000;
/** How long a server gets to make a pairing token. */
const PAIR_LIMIT_MS = 15_000;
/** How long a server that is being deleted gets to sign out of GitHub. */
const SIGN_OUT_LIMIT_MS = 5000;

type Work = { server: Doc<"codeServers">; account: Doc<"cloudAccounts"> };

function keyOf(account: Doc<"cloudAccounts">): GcpKey {
  return parseKey(unseal(account.keyCipher));
}

function repo() {
  return {
    url: process.env.CODE_SERVER_REPO || "https://github.com/BirdWatchOS/factory.git",
    ref: process.env.CODE_SERVER_REF || "main",
  };
}

type Status = Doc<"codeServers">["status"];

/** Marks the server failed, unless it moved on meanwhile (a delete wins). */
async function setError(ctx: ActionCtx, id: Id<"codeServers">, message: string, from: Status[]) {
  return await ctx.runMutation(internal.codeServers.patch, {
    id,
    status: "error",
    message,
    ifStatus: from,
  });
}

// ---------------------------------------------------------------------------
// Cloud accounts

async function addAccount(
  ctx: ActionCtx,
  a: {
    name: string;
    keyJson: string;
    zone: string;
    vmServiceAccount?: string | undefined;
    createdBy: string;
  },
): Promise<Id<"cloudAccounts">> {
  const name = a.name.trim();
  if (name.length < 1 || name.length > 60)
    fail("invalid_request", "A cloud account name is 1 to 60 characters.");
  const zone = a.zone.trim();
  if (!/^[a-z]+-[a-z]+[0-9]+-[a-z]$/.test(zone))
    fail("invalid_request", "A zone looks like us-central1-a.");
  const vmServiceAccount = a.vmServiceAccount?.trim() || undefined;
  if (vmServiceAccount && !/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(vmServiceAccount)) {
    fail(
      "invalid_request",
      "The VM service account is an email ending in .iam.gserviceaccount.com.",
    );
  }
  let key: GcpKey;
  try {
    key = parseKey(a.keyJson);
  } catch (error) {
    fail("invalid_request", (error as Error).message);
  }
  // Prove the key works and may use Compute Engine in this zone before keeping it.
  try {
    const c = clients(key);
    await c.instances.list({ project: key.projectId, zone, maxResults: 1 });
  } catch (error) {
    fail("cloud_error", `Google Cloud refused the key: ${cloudMessage(error)}`);
  }
  return await ctx.runMutation(internal.codeServers.insertCloudAccount, {
    name,
    projectId: key.projectId,
    clientEmail: key.clientEmail,
    zone,
    ...(vmServiceAccount ? { vmServiceAccount } : {}),
    keyCipher: seal(a.keyJson),
    createdBy: a.createdBy,
  });
}

/** Owners add a Google Cloud service account key (Settings, Cloud accounts). */
export const addCloudAccount = action({
  args: {
    name: v.string(),
    keyJson: v.string(),
    zone: v.string(),
    vmServiceAccount: v.optional(v.string()),
  },
  returns: v.id("cloudAccounts"),
  handler: async (ctx, a): Promise<Id<"cloudAccounts">> => {
    const me = await ctx.runQuery(internal.codeServers.viewerRole, {});
    if (me.role !== "owner") fail("forbidden", "Only owners add cloud accounts.");
    return await addAccount(ctx, { ...a, createdBy: me.principal });
  },
});

/** The same from the command line (npx convex run), for the first account of a deployment. */
export const importCloudAccount = internalAction({
  args: {
    name: v.string(),
    keyJson: v.string(),
    zone: v.string(),
    vmServiceAccount: v.optional(v.string()),
    createdBy: v.string(),
  },
  returns: v.id("cloudAccounts"),
  handler: async (ctx, a): Promise<Id<"cloudAccounts">> => await addAccount(ctx, a),
});

// ---------------------------------------------------------------------------
// Creating a server

async function ensureFirewall(c: ReturnType<typeof clients>) {
  try {
    await c.firewalls.get({ project: c.project, firewall: FIREWALL_RULE });
    return;
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  // HTTPS to the server, and HTTP for the certificate challenge (Let's Encrypt, IP certificate).
  const [op] = await c.firewalls.insert({
    project: c.project,
    firewallResource: {
      name: FIREWALL_RULE,
      network: "global/networks/default",
      direction: "INGRESS",
      allowed: [{ IPProtocol: "tcp", ports: ["80", "443"] }],
      sourceRanges: ["0.0.0.0/0"],
      targetTags: [NETWORK_TAG],
      description: "Factory code servers: HTTPS, and HTTP for the certificate challenge.",
    },
  });
  await c.wait(op, {});
}

async function reserveAddress(
  c: ReturnType<typeof clients>,
  region: string,
  name: string,
): Promise<string> {
  try {
    const [op] = await c.addresses.insert({
      project: c.project,
      region,
      addressResource: {
        name,
        addressType: "EXTERNAL",
        networkTier: "PREMIUM",
        description: "Factory code server",
      },
    });
    await c.wait(op, { region });
  } catch (error) {
    if (!/already exists/i.test(cloudMessage(error))) throw error;
  }
  const [address] = await c.addresses.get({ project: c.project, region, address: name });
  if (!address.address) throw new Error("Google Cloud gave the address no IP.");
  return address.address;
}

export const provision = internalAction({
  args: { id: v.id("codeServers") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const work: Work | null = await ctx.runQuery(internal.codeServers.forWork, a);
    if (!work || work.server.status !== "creating") return null;
    const { server, account } = work;
    try {
      const c = clients(keyOf(account));
      const region = regionOf(server.zone);
      await ensureFirewall(c);
      const ip = await reserveAddress(c, region, `${server.instanceName}-ip`);
      const secret = randomBytes(32).toString("base64url");
      const { url, ref } = repo();
      const [op] = await c.instances.insert({
        project: c.project,
        zone: server.zone,
        instanceResource: {
          name: server.instanceName,
          description: `Factory code server "${server.name}" for ${server.owner}`,
          machineType: `zones/${server.zone}/machineTypes/${server.machineType}`,
          disks: [
            {
              boot: true,
              autoDelete: true,
              initializeParams: {
                sourceImage: IMAGE,
                diskSizeGb: String(server.diskGb),
                diskType: `zones/${server.zone}/diskTypes/pd-balanced`,
              },
            },
          ],
          networkInterfaces: [
            {
              network: "global/networks/default",
              accessConfigs: [
                { name: "External NAT", type: "ONE_TO_ONE_NAT", natIP: ip, networkTier: "PREMIUM" },
              ],
            },
          ],
          ...(account.vmServiceAccount
            ? {
                serviceAccounts: [
                  {
                    email: account.vmServiceAccount,
                    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
                  },
                ],
              }
            : {}),
          tags: { items: [NETWORK_TAG] },
          labels: { app: "factory", "factory-role": "code-server" },
          metadata: {
            items: [
              { key: "startup-script", value: CODE_SERVER_BOOTSTRAP },
              { key: "factory-repo", value: url },
              { key: "factory-ref", value: ref },
              { key: "factory-server-name", value: server.name },
              // Only the hash: anything on the VM can read its metadata.
              {
                key: "factory-pair-secret-sha256",
                value: createHash("sha256").update(secret).digest("hex"),
              },
              { key: "enable-oslogin", value: "TRUE" },
              { key: "block-project-ssh-keys", value: "TRUE" },
              { key: "enable-guest-attributes", value: "TRUE" },
            ],
          },
        },
      });
      await c.wait(op, { zone: server.zone });
      const moved = await ctx.runMutation(internal.codeServers.patch, {
        id: a.id,
        status: "setting_up",
        message: "Setting up T3 Code's server (about 4 minutes)",
        ip,
        pairSecretCipher: seal(secret),
        phaseStartedAt: Date.now(),
        ifStatus: ["creating"],
      });
      // Not "creating" any more means someone deleted it meanwhile: remove what was made.
      if (moved) await ctx.scheduler.runAfter(POLL_MS * 2, internal.codeServersNode.poll, a);
      else await ctx.scheduler.runAfter(0, internal.codeServersNode.destroy, a);
    } catch (error) {
      console.error("Creating a code server failed:", error);
      const marked = await setError(
        ctx,
        a.id,
        `Could not create the machine: ${cloudMessage(error)}`,
        ["creating"],
      );
      if (!marked) await ctx.scheduler.runAfter(0, internal.codeServersNode.destroy, a);
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Waiting for a server

interface Health {
  ok: boolean;
  server: boolean;
  /** False until this boot's setup has finished. A helper from before the field sends none. */
  setup?: boolean;
}

async function health(ip: string): Promise<Health | null> {
  try {
    const res = await fetch(`https://${ip}/__factory/health`, {
      redirect: "error", // as in callHelper
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    return (await res.json()) as Health;
  } catch {
    return null;
  }
}

/**
 * Ready means T3's server answers and this boot's setup has finished. After a restart, the
 * server built last time answers at once, while setup still runs and may stop it to rebuild. A
 * helper from before the setup field sends none, and counts as ready when T3's server answers.
 */
function isReady(h: Health | null): boolean {
  return h?.server === true && h.setup !== false;
}

/** The setup's own progress line, from the VM's guest attributes ("factory/status", "factory/message"). */
async function progress(c: ReturnType<typeof clients>, server: Doc<"codeServers">) {
  try {
    const [attrs] = await c.instances.getGuestAttributes({
      project: c.project,
      zone: server.zone,
      instance: server.instanceName,
      queryPath: "factory/",
    });
    const items = attrs.queryValue?.items ?? [];
    const get = (key: string) => items.find((i) => i.key === key)?.value ?? null;
    return { status: get("status"), message: get("message") };
  } catch {
    return { status: null, message: null };
  }
}

export const poll = internalAction({
  args: {
    id: v.id("codeServers"),
    /** When Factory started the VM, for the polls after a start (OLD_REPORT_MS). */
    startedAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, a) => {
    const work: Work | null = await ctx.runQuery(internal.codeServers.forWork, { id: a.id });
    if (!work) return null;
    const { server, account } = work;
    if (server.status !== "setting_up" && server.status !== "starting") return null;
    const waiting = [server.status];
    if (server.ip) {
      if (isReady(await health(server.ip))) {
        await ctx.runMutation(internal.codeServers.patch, {
          id: a.id,
          status: "ready",
          message: null,
          readyAt: Date.now(),
          ifStatus: waiting,
        });
        return null;
      }
    }
    try {
      const c = clients(keyOf(account));
      const old = a.startedAt !== undefined && Date.now() - a.startedAt < OLD_REPORT_MS;
      const p = old ? { status: null, message: null } : await progress(c, server);
      if (p.status === "error") {
        await ctx.runMutation(internal.codeServers.patch, {
          id: a.id,
          status: "error",
          // The machine still runs, and setup runs only when it boots: Start alone changes nothing.
          message: `Setup failed on the machine. Stop this server, then start it, to try again. Details: ${p.message ?? "none"}`,
          ifStatus: waiting,
        });
        return null;
      }
      if (p.message) {
        await ctx.runMutation(internal.codeServers.patch, {
          id: a.id,
          message: p.message,
          ifStatus: waiting,
        });
      }
    } catch (error) {
      console.error("Reading a code server's progress failed:", error);
    }
    const limit = LIMIT_MS[server.status as keyof typeof LIMIT_MS];
    if (Date.now() - server.phaseStartedAt > limit) {
      await ctx.runMutation(internal.codeServers.patch, {
        id: a.id,
        status: "error",
        message: `The server did not answer within ${Math.round(limit / 60_000)} minutes.`,
        ifStatus: waiting,
      });
      return null;
    }
    await ctx.scheduler.runAfter(POLL_MS, internal.codeServersNode.poll, a);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Start, stop, delete, refresh

export const power = internalAction({
  args: { id: v.id("codeServers"), op: v.union(v.literal("start"), v.literal("stop")) },
  returns: v.null(),
  handler: async (ctx, a) => {
    const work: Work | null = await ctx.runQuery(internal.codeServers.forWork, { id: a.id });
    if (!work) return null;
    const { server, account } = work;
    try {
      const c = clients(keyOf(account));
      const request = { project: c.project, zone: server.zone, instance: server.instanceName };
      const [op] =
        a.op === "start" ? await c.instances.start(request) : await c.instances.stop(request);
      await c.wait(op, { zone: server.zone });
      if (a.op === "stop") {
        await ctx.runMutation(internal.codeServers.patch, {
          id: a.id,
          status: "stopped",
          message: null,
          ifStatus: ["stopping"],
        });
      } else {
        const startedAt = Date.now();
        const moved = await ctx.runMutation(internal.codeServers.patch, {
          id: a.id,
          message: "Booting",
          phaseStartedAt: startedAt,
          ifStatus: ["starting"],
        });
        if (moved) {
          const next = { id: a.id, startedAt };
          await ctx.scheduler.runAfter(POLL_MS, internal.codeServersNode.poll, next);
        }
      }
    } catch (error) {
      console.error(`Code server ${a.op} failed:`, error);
      await setError(ctx, a.id, `Could not ${a.op} the machine: ${cloudMessage(error)}`, [
        a.op === "start" ? "starting" : "stopping",
      ]);
    }
    return null;
  },
});

/**
 * Signs a server out of GitHub while it can still be asked, so its GitHub sign-in does not
 * outlive the machine. Best effort: a server that is stopped or broken does not answer, and is
 * deleted all the same.
 */
async function signOutOfGitHub(server: Doc<"codeServers">): Promise<void> {
  if (!server.ip || !server.pairSecretCipher) return;
  try {
    await callHelper(
      { ip: server.ip, pairSecretCipher: server.pairSecretCipher },
      "POST",
      "accounts/github/logout",
      {},
      SIGN_OUT_LIMIT_MS,
    );
  } catch {
    // The delete goes on whatever happened here.
  }
}

export const destroy = internalAction({
  args: { id: v.id("codeServers") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const work: Work | null = await ctx.runQuery(internal.codeServers.forWork, a);
    if (!work) {
      await ctx.runMutation(internal.codeServers.deleteRow, a);
      return null;
    }
    const { server, account } = work;
    await signOutOfGitHub(server);
    try {
      const c = clients(keyOf(account));
      try {
        const [op] = await c.instances.delete({
          project: c.project,
          zone: server.zone,
          instance: server.instanceName,
        });
        await c.wait(op, { zone: server.zone });
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
      const region = regionOf(server.zone);
      try {
        const [op] = await c.addresses.delete({
          project: c.project,
          region,
          address: `${server.instanceName}-ip`,
        });
        await c.wait(op, { region });
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
      await ctx.runMutation(internal.codeServers.deleteRow, a);
    } catch (error) {
      console.error("Deleting a code server failed:", error);
      await setError(ctx, a.id, `Could not delete the machine: ${cloudMessage(error)}`, [
        "deleting",
      ]);
    }
    return null;
  },
});

/** Reads the VM's real state, for a server that was stopped or changed outside Factory. */
export const refresh = action({
  args: { id: v.id("codeServers") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const { server, account } = await ctx.runQuery(internal.codeServers.forViewer, {
      id: a.id,
      ownerOnly: false,
    });
    const s = server as Doc<"codeServers">;
    if (s.status === "creating" || s.status === "deleting") return null;
    let state: string | null | undefined;
    try {
      const c = clients(keyOf(account as Doc<"cloudAccounts">));
      const [instance] = await c.instances.get({
        project: c.project,
        zone: s.zone,
        instance: s.instanceName,
      });
      state = instance.status;
    } catch (error) {
      if (isNotFound(error)) {
        await setError(
          ctx,
          a.id,
          "The machine no longer exists in Google Cloud. Delete this server.",
          [s.status],
        );
        return null;
      }
      fail("cloud_error", `Google Cloud did not answer: ${cloudMessage(error)}`);
    }
    if (state === "TERMINATED" || state === "STOPPED" || state === "SUSPENDED") {
      await ctx.runMutation(internal.codeServers.patch, {
        id: a.id,
        status: "stopped",
        message: null,
        ifStatus: [s.status],
      });
      return null;
    }
    if (state === "RUNNING" && s.ip) {
      if (isReady(await health(s.ip))) {
        await ctx.runMutation(internal.codeServers.patch, {
          id: a.id,
          status: "ready",
          message: null,
          // When it turned Ready, as poll writes it. A server that was Ready already keeps its time.
          ...(s.status === "ready" ? {} : { readyAt: Date.now() }),
          ifStatus: [s.status],
        });
        return null;
      }
      if (s.status === "ready" || s.status === "error") {
        const moved = await ctx.runMutation(internal.codeServers.patch, {
          id: a.id,
          status: "starting",
          message: "Waiting for the server to answer",
          phaseStartedAt: Date.now(),
          ifStatus: [s.status],
        });
        if (moved) await ctx.scheduler.runAfter(0, internal.codeServersNode.poll, { id: a.id });
      }
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Pairing

/**
 * A one-time pairing token from the server, for the app at /code: the browser opens
 * /code/pair?host=<url>#token=<token> and T3 Code's own pairing takes it from there. Only the
 * server's owner may ask. Factory proves itself to the server's helper with the secret it made
 * when it created the VM (the VM holds only its hash).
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
