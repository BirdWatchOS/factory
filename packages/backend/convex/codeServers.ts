// Code servers and the cloud accounts they run in (docs/code/servers.md). A code server is a
// VM running T3 Code's server; the app at /code pairs with it and talks to it directly. Reads
// and writes are here; every call to Google Cloud or to a server is in codeServersNode.ts and
// codeServerRemote.ts.
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import type { Caller } from "./lib/caller";
import { viewerCaller } from "./lib/caller";
import { fail } from "./lib/errors";
import { viewerMutation, viewerQuery } from "./lib/functions";
import { codeServerStatus } from "./schema";

/** Machine sizes a server may have (docs/plans/agent-machines/03-gcp-plan.md#the-machine). */
export const MACHINE_TYPES = ["e2-standard-2", "e2-standard-4", "e2-standard-8"];
export const DISK_SIZES_GB = [50, 100, 200];
/** What a new server gets unless create is told otherwise: 2 vCPU, 8 GB (D103) and a 100 GB disk. */
export const DEFAULT_MACHINE_TYPE = "e2-standard-2";
export const DEFAULT_DISK_GB = 100;
const MAX_SERVERS_PER_PERSON = 5;
const MAX_NAME_LENGTH = 40;
/** A server still "creating" after this long had its create action fail before it started. */
const CREATE_STALE_MS = 15 * 60_000;

const serverV = v.object({
  id: v.id("codeServers"),
  name: v.string(),
  owner: v.string(),
  mine: v.boolean(),
  status: codeServerStatus,
  message: v.union(v.string(), v.null()),
  url: v.union(v.string(), v.null()),
  machineType: v.string(),
  diskGb: v.number(),
  zone: v.string(),
  cloudAccount: v.string(),
  createdAt: v.number(),
  readyAt: v.union(v.number(), v.null()),
});

const cloudAccountV = v.object({
  id: v.id("cloudAccounts"),
  provider: v.literal("gcp"),
  name: v.string(),
  projectId: v.string(),
  zone: v.string(),
  clientEmail: v.string(),
  vmServiceAccount: v.union(v.string(), v.null()),
  createdBy: v.string(),
  createdAt: v.number(),
  servers: v.number(),
});

/** The caller's own servers; owners see everyone's, to keep an eye on what runs and costs. */
export const list = viewerQuery({
  args: {},
  returns: v.array(serverV),
  handler: async (ctx) => {
    const rows =
      ctx.caller.role === "owner"
        ? await ctx.db.query("codeServers").take(500)
        : await ctx.db
            .query("codeServers")
            .withIndex("by_owner", (q) => q.eq("owner", ctx.caller.principal))
            .take(MAX_SERVERS_PER_PERSON * 4);
    const names = new Map<Id<"cloudAccounts">, string>();
    for (const r of rows) {
      if (!names.has(r.cloudAccountId)) {
        names.set(r.cloudAccountId, (await ctx.db.get(r.cloudAccountId))?.name ?? "(removed)");
      }
    }
    return rows
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((r) => ({
        id: r._id,
        name: r.name,
        owner: r.owner,
        mine: r.owner === ctx.caller.principal,
        status: r.status,
        message: r.message ?? null,
        url: r.ip ? `https://${r.ip}` : null,
        machineType: r.machineType,
        diskGb: r.diskGb,
        zone: r.zone,
        cloudAccount: names.get(r.cloudAccountId) ?? "(removed)",
        createdAt: r.createdAt,
        readyAt: r.readyAt ?? null,
      }));
  },
});

/**
 * Cloud accounts, oldest first, without their keys: the first is the one Add server uses (create).
 * Owners prepare them on their own settings page; anyone signed in may read the list, which the
 * Servers page uses to know whether a server can be added.
 */
export const cloudAccounts = viewerQuery({
  args: {},
  returns: v.array(cloudAccountV),
  handler: async (ctx) => {
    const rows = await ctx.db.query("cloudAccounts").order("asc").take(100);
    const out = [];
    for (const r of rows) {
      const servers = await ctx.db
        .query("codeServers")
        .withIndex("by_cloud_account", (q) => q.eq("cloudAccountId", r._id))
        .take(500);
      out.push({
        id: r._id,
        provider: r.provider,
        name: r.name,
        projectId: r.projectId,
        zone: r.zone,
        clientEmail: r.clientEmail,
        vmServiceAccount: r.vmServiceAccount ?? null,
        createdBy: r.createdBy,
        createdAt: r.createdAt,
        servers: servers.length,
      });
    }
    return out;
  },
});

function instanceSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  return `factory-code-${slug || "server"}-${Date.now().toString(36).slice(-5)}`;
}

/**
 * A name none of the person's servers has: their handle, then <handle>-2, <handle>-3, and so on.
 * Names are compared without case, the way people read them.
 */
function freeName(handle: string, servers: Doc<"codeServers">[]): string {
  const taken = new Set(servers.map((s) => s.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`;
    const name = `${handle.slice(0, MAX_NAME_LENGTH - suffix.length)}${suffix}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/**
 * Adds a code server: a new VM, set up in the background. One click is enough, because owners
 * prepare the rest: every argument is optional. A missing one becomes the oldest cloud account,
 * DEFAULT_MACHINE_TYPE, DEFAULT_DISK_GB, or a name from the person's handle. Values that are
 * given are checked.
 */
export const create = viewerMutation({
  args: {
    name: v.optional(v.string()),
    cloudAccountId: v.optional(v.id("cloudAccounts")),
    machineType: v.optional(v.string()),
    diskGb: v.optional(v.number()),
  },
  returns: v.id("codeServers"),
  handler: async (ctx, a) => {
    const given = a.name?.trim();
    if (given !== undefined && (given.length < 1 || given.length > MAX_NAME_LENGTH))
      fail("invalid_request", `A server name is 1 to ${MAX_NAME_LENGTH} characters.`);
    const machineType = a.machineType ?? DEFAULT_MACHINE_TYPE;
    if (!MACHINE_TYPES.includes(machineType))
      fail("invalid_request", "Pick one of the listed machine sizes.");
    const diskGb = a.diskGb ?? DEFAULT_DISK_GB;
    if (!DISK_SIZES_GB.includes(diskGb))
      fail("invalid_request", "Pick one of the listed disk sizes.");
    let account: Doc<"cloudAccounts"> | null;
    if (a.cloudAccountId === undefined) {
      // The first account the owners added (a table query runs in creation order).
      account = await ctx.db.query("cloudAccounts").order("asc").first();
      if (!account) {
        fail(
          "not_configured",
          "No cloud account yet. An owner adds one in Settings, Cloud accounts.",
        );
      }
    } else {
      account = await ctx.db.get(a.cloudAccountId);
      if (!account) fail("not_found", "No such cloud account.");
    }
    const mine = await ctx.db
      .query("codeServers")
      .withIndex("by_owner", (q) => q.eq("owner", ctx.caller.principal))
      .take(MAX_SERVERS_PER_PERSON + 1);
    if (mine.length >= MAX_SERVERS_PER_PERSON) {
      fail("conflict", `You already have ${MAX_SERVERS_PER_PERSON} servers. Delete one first.`);
    }
    // Below the limit, mine holds every server the person has, so the name is free.
    const name = given ?? freeName(ctx.caller.handle, mine);
    const now = Date.now();
    const id = await ctx.db.insert("codeServers", {
      name,
      owner: ctx.caller.principal,
      cloudAccountId: account._id,
      instanceName: instanceSlug(name),
      zone: account.zone,
      machineType,
      diskGb,
      status: "creating",
      message: "Creating the machine",
      phaseStartedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.codeServersNode.provision, { id });
    return id;
  },
});

/** The server's owner, or a board owner, may start, stop or delete it. */
async function manageable(
  ctx: { db: { get: (id: Id<"codeServers">) => Promise<Doc<"codeServers"> | null> } },
  caller: Caller,
  id: Id<"codeServers">,
) {
  const server = await ctx.db.get(id);
  if (!server) fail("not_found", "No such server.");
  if (server.owner !== caller.principal && caller.role !== "owner") {
    fail("forbidden", "Only the server's owner or a board owner can change it.");
  }
  return server;
}

export const start = viewerMutation({
  args: { id: v.id("codeServers") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const server = await manageable(ctx, ctx.caller, a.id);
    if (server.status !== "stopped" && server.status !== "error") {
      fail("conflict", "Only a stopped server can be started.");
    }
    const now = Date.now();
    await ctx.db.patch(a.id, {
      status: "starting",
      message: "Starting the machine",
      phaseStartedAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.codeServersNode.power, { id: a.id, op: "start" });
    return null;
  },
});

export const stop = viewerMutation({
  args: { id: v.id("codeServers") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const server = await manageable(ctx, ctx.caller, a.id);
    if (server.status !== "ready" && server.status !== "error" && server.status !== "setting_up") {
      fail("conflict", "Only a running server can be stopped.");
    }
    const now = Date.now();
    await ctx.db.patch(a.id, {
      status: "stopping",
      message: "Stopping the machine",
      phaseStartedAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.codeServersNode.power, { id: a.id, op: "stop" });
    return null;
  },
});

/** Deletes the VM, its disk and its address. Work on the machine that was not pushed is lost. */
export const remove = viewerMutation({
  args: { id: v.id("codeServers") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const server = await manageable(ctx, ctx.caller, a.id);
    if (server.status === "deleting") return null;
    const now = Date.now();
    await ctx.db.patch(a.id, {
      status: "deleting",
      message: "Deleting the machine",
      phaseStartedAt: now,
      updatedAt: now,
    });
    // While the machine is still being created, provision finishes first and then hands it to
    // destroy, so no VM is left running without a row. A create that never ran is deleted now.
    if (server.status !== "creating" || now - server.phaseStartedAt > CREATE_STALE_MS) {
      await ctx.scheduler.runAfter(0, internal.codeServersNode.destroy, { id: a.id });
    }
    return null;
  },
});

export const removeCloudAccount = viewerMutation({
  args: { id: v.id("cloudAccounts") },
  returns: v.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners remove cloud accounts.");
    const used = await ctx.db
      .query("codeServers")
      .withIndex("by_cloud_account", (q) => q.eq("cloudAccountId", a.id))
      .first();
    if (used) fail("conflict", "Delete the servers in this account first.");
    await ctx.db.delete(a.id);
    return null;
  },
});

// ---------------------------------------------------------------------------
// For codeServersNode.ts and codeServerRemote.ts

export const viewerRole = internalQuery({
  args: {},
  returns: v.object({
    principal: v.string(),
    handle: v.string(),
    role: v.union(v.literal("owner"), v.literal("member"), v.null()),
  }),
  handler: async (ctx) => {
    const caller = await viewerCaller(ctx);
    return { principal: caller.principal, handle: caller.handle, role: caller.role };
  },
});

/** A server and its cloud account, for the background work. Null once deleted. */
export const forWork = internalQuery({
  args: { id: v.id("codeServers") },
  returns: v.union(v.null(), v.object({ server: v.any(), account: v.any() })),
  handler: async (ctx, a) => {
    const server = await ctx.db.get(a.id);
    if (!server) return null;
    const account = await ctx.db.get(server.cloudAccountId);
    if (!account) return null;
    return { server, account };
  },
});

/**
 * The same, for a signed-in person who may act on it. ownerOnly needs the server's own owner:
 * pairing a browser, and the sign-ins and projects on the server (codeServerRemote.ts), are the
 * person's own, so a board owner who does not own the server is refused.
 */
export const forViewer = internalQuery({
  args: { id: v.id("codeServers"), ownerOnly: v.boolean() },
  returns: v.object({ server: v.any(), account: v.any(), handle: v.string() }),
  handler: async (ctx, a) => {
    const caller = await viewerCaller(ctx);
    const server = await ctx.db.get(a.id);
    if (!server) fail("not_found", "No such server.");
    if (
      a.ownerOnly
        ? server.owner !== caller.principal
        : server.owner !== caller.principal && caller.role !== "owner"
    ) {
      fail(
        "forbidden",
        a.ownerOnly
          ? "Only the server's owner can connect to it."
          : "You cannot change this server.",
      );
    }
    const account = await ctx.db.get(server.cloudAccountId);
    if (!account) fail("not_found", "The server's cloud account was removed.");
    return { server, account, handle: caller.handle };
  },
});

export const patch = internalMutation({
  args: {
    id: v.id("codeServers"),
    status: v.optional(codeServerStatus),
    message: v.optional(v.union(v.string(), v.null())),
    ip: v.optional(v.string()),
    pairSecretCipher: v.optional(v.string()),
    readyAt: v.optional(v.number()),
    phaseStartedAt: v.optional(v.number()),
    /** Only patch while the server is still in one of these states (a delete wins). */
    ifStatus: v.optional(v.array(codeServerStatus)),
  },
  returns: v.boolean(),
  handler: async (ctx, { id, message, ifStatus, ...rest }) => {
    const server = await ctx.db.get(id);
    if (!server) return false;
    if (ifStatus && !ifStatus.includes(server.status)) return false;
    await ctx.db.patch(id, {
      ...rest,
      ...(message === undefined ? {} : { message: message ?? undefined }),
      updatedAt: Date.now(),
    });
    return true;
  },
});

export const deleteRow = internalMutation({
  args: { id: v.id("codeServers") },
  returns: v.null(),
  handler: async (ctx, a) => {
    if (await ctx.db.get(a.id)) await ctx.db.delete(a.id);
    return null;
  },
});

export const insertCloudAccount = internalMutation({
  args: {
    name: v.string(),
    projectId: v.string(),
    clientEmail: v.string(),
    zone: v.string(),
    vmServiceAccount: v.optional(v.string()),
    keyCipher: v.string(),
    createdBy: v.string(),
  },
  returns: v.id("cloudAccounts"),
  handler: async (ctx, a) => {
    return await ctx.db.insert("cloudAccounts", { provider: "gcp", ...a, createdAt: Date.now() });
  },
});
