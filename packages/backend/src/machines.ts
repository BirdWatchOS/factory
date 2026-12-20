// Machines (D131, D132, D136): a real computer that runs its owner's sessions, many at once. A
// person with role owner adds a machine for a person, themselves by default. Each person has at
// most one live machine, and only that person's sessions run on it. This file keeps the
// machine's Postgres record. The web app's server asks the machine provider (Google Cloud) to
// create, start and stop the machine itself. A machine's secret is derived from
// MACHINE_ROOT_SECRET, never stored; its power state, heartbeat and subscription login are live
// facts read from the machine provider and Redis.
import * as z from "zod";

import type { Machine, Person } from "./db/rows";
import { type Db, sql } from "./db/sql";
import { audit } from "./lib/audit";
import { type Caller, viewerPerson } from "./lib/caller";
import { fail } from "./lib/errors";
import { internalMutation, internalQuery } from "./functions";
import { viewerMutation, viewerQuery } from "./lib/functions";
import { peopleTopic } from "./realtime";

/** Longest machine name in characters. */
export const MACHINE_NAME_MAX = 60;
/** The start of each instance name when MACHINE_NAME_PREFIX is not set. */
export const MACHINE_NAME_PREFIX_DEFAULT = "factory-m-";
/** The Compute Engine zone when GCP_ZONE is not set. */
export const MACHINE_ZONE_DEFAULT = "us-central1-a";
/**
 * A prefix of at most 14 characters keeps <prefix><machineId> a valid Compute Engine name: a
 * lowercase letter first, then lowercase letters, digits and hyphens, at most 63 in all.
 */
const PREFIX = /^[a-z][a-z0-9-]{0,13}$/;
/** A Compute Engine zone, such as us-central1-a. */
const ZONE = /^[a-z]+-[a-z]+[0-9]+-[a-z]$/;
/** Most machines list returns. */
const LIST_MAX = 500;

const machineProviderV = z.literal("google-cloud");

const machineV = z.strictObject({
  machineId: z.string(),
  name: z.string(),
  owner: z.string(),
  /** The owning person's display name, or null when no such person is found. */
  ownerName: z.union([z.string(), z.null()]),
  machineProvider: machineProviderV,
  instance: z.string(),
  zone: z.string(),
  createdAt: z.number(),
  deletedAt: z.union([z.number(), z.null()]),
});

/** What server code needs to reach a machine through its machine provider and Redis. */
const hostV = z.strictObject({
  machineId: z.string(),
  owner: z.string(),
  name: z.string(),
  instance: z.string(),
  zone: z.string(),
  machineProvider: machineProviderV,
  secretVersion: z.number(),
  enrolledAt: z.union([z.number(), z.null()]),
  deletedAt: z.union([z.number(), z.null()]),
});

type MachineRow = Machine & { ownerName: string | null };

/** Machines with their owner's display name. Add a where clause after it. */
const WITH_OWNER = sql`select m.*, p.name as owner_name from machines m
  left join people p on m.owner = 'user:' || p.handle`;

function view(row: MachineRow) {
  return {
    machineId: row.machineId,
    name: row.name,
    owner: row.owner,
    ownerName: row.ownerName,
    machineProvider: row.machineProvider,
    instance: row.instance,
    zone: row.zone,
    createdAt: row.createdAt,
    deletedAt: row.deletedAt,
  };
}

function hostView(row: Machine) {
  return {
    machineId: row.machineId,
    owner: row.owner,
    name: row.name,
    instance: row.instance,
    zone: row.zone,
    machineProvider: row.machineProvider,
    secretVersion: row.secretVersion,
    enrolledAt: row.enrolledAt,
    deletedAt: row.deletedAt,
  };
}

/** One line, trimmed, 1 to MACHINE_NAME_MAX characters. Control characters become spaces. */
function machineName(value: string): string {
  const name = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
  const length = Array.from(name).length;
  if (length < 1 || length > MACHINE_NAME_MAX) {
    fail("invalid_request", `A machine name is 1 to ${MACHINE_NAME_MAX} characters.`);
  }
  return name;
}

/** The instance name prefix and zone from the server settings. A bad setting is a server fault. */
function placement(): { prefix: string; zone: string } {
  const prefix = process.env.MACHINE_NAME_PREFIX || MACHINE_NAME_PREFIX_DEFAULT;
  const zone = process.env.GCP_ZONE || MACHINE_ZONE_DEFAULT;
  if (!PREFIX.test(prefix)) {
    throw new Error(
      "MACHINE_NAME_PREFIX must be 1 to 14 lowercase letters, digits and hyphens, a letter first.",
    );
  }
  if (!ZONE.test(zone))
    throw new Error("GCP_ZONE must be a Compute Engine zone, such as us-central1-a.");
  return { prefix, zone };
}

/** The active person behind a principal (user:<handle>), or not_found. */
async function activePerson(db: Db, principal: string): Promise<Person> {
  const person = principal.startsWith("user:")
    ? await db.maybe<Person>(
        sql`select * from people where handle = ${principal.slice("user:".length)}`,
      )
    : null;
  if (!person || person.disabledAt !== null) fail("not_found", `No person ${principal}.`);
  return person;
}

/** May the caller see and manage this machine: its owner or a person with role owner. */
function mayManage(caller: Caller, row: Machine): boolean {
  return row.owner === caller.principal || caller.role === "owner";
}

async function byMachineId(db: Db, machineId: string): Promise<MachineRow | null> {
  return await db.maybe<MachineRow>(sql`${WITH_OWNER} where m.machine_id = ${machineId}`);
}

/**
 * Adds a machine record for a person (role owners only) and returns its machineId, a new
 * lowercase UUID made here, like a session's ID. The owner defaults to the caller and must be an
 * active person without a live machine. The instance name is MACHINE_NAME_PREFIX (default
 * factory-m-) followed by the machineId, and the zone is GCP_ZONE (default us-central1-a). The web
 * app's server then asks the machine provider to create the machine.
 */
export const create = viewerMutation({
  args: { name: z.string(), owner: z.string().optional() },
  returns: z.string(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners add machines.");
    const name = machineName(a.name);
    const owner = a.owner?.trim() || ctx.caller.principal;
    await activePerson(ctx.db, owner);
    const live = await ctx.db.maybe<{ id: string }>(
      sql`select id from machines where owner = ${owner} and deleted_at is null`,
    );
    if (live) fail("conflict", "This person already has a machine.");
    const { prefix, zone } = placement();
    const machineId = crypto.randomUUID();
    await ctx.db.insert("machines", {
      machineId,
      owner,
      name,
      machineProvider: "google-cloud",
      instance: `${prefix}${machineId}`,
      zone,
      secretVersion: 1,
      enrolledAt: null,
      createdBy: ctx.caller.principal,
      createdAt: Date.now(),
      deletedAt: null,
    });
    await audit(ctx, {
      actor: ctx.caller.actor,
      action: "machine.created",
      target: `machine:${machineId}`,
      details: { name, owner, instance: `${prefix}${machineId}`, zone },
    });
    ctx.changed(peopleTopic());
    return machineId;
  },
});

/**
 * Live machines, oldest first: every one for a person with role owner, otherwise only the
 * caller's own.
 */
export const list = viewerQuery({
  args: {},
  returns: z.array(machineV),
  handler: async (ctx) => {
    const mine =
      ctx.caller.role === "owner" ? sql.empty : sql`and m.owner = ${ctx.caller.principal}`;
    const rows = await ctx.db.many<MachineRow>(
      sql`${WITH_OWNER} where m.deleted_at is null ${mine}
          order by m.created_at, m.id limit ${LIST_MAX}`,
    );
    return rows.map(view);
  },
});

/**
 * One machine, deleted ones included, when the caller is its owner or a person with role owner;
 * otherwise null.
 */
export const get = viewerQuery({
  args: { machineId: z.string() },
  returns: z.union([machineV, z.null()]),
  handler: async (ctx, a) => {
    const row = await byMachineId(ctx.db, a.machineId);
    return row && mayManage(ctx.caller, row) ? view(row) : null;
  },
});

/** Renames a live machine. Its owner or a person with role owner may; anyone else gets not_found. */
export const rename = viewerMutation({
  args: { machineId: z.string(), name: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<Machine>(
      sql`select * from machines where machine_id = ${a.machineId}`,
    );
    if (!row || row.deletedAt !== null || !mayManage(ctx.caller, row)) {
      fail("not_found", "No such machine.");
    }
    const name = machineName(a.name);
    if (name !== row.name) {
      await ctx.db.patch("machines", row.id, { name });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

/**
 * A machine as server code needs it to reach the machine, deleted ones included, or null when it
 * does not exist. For workflow steps, the machines route and the backstop job, which run without
 * a person or check the person themselves.
 */
export const forHost = internalQuery({
  args: { machineId: z.string() },
  returns: z.union([hostV, z.null()]),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<Machine>(
      sql`select * from machines where machine_id = ${a.machineId}`,
    );
    return row ? hostView(row) : null;
  },
});

/** Every live machine, oldest first, as forHost shows it. For the backstop job. */
export const live = internalQuery({
  args: {},
  returns: z.array(hostV),
  handler: async (ctx) => {
    const rows = await ctx.db.many<Machine>(
      sql`select * from machines where deleted_at is null order by created_at, id`,
    );
    return rows.map(hostView);
  },
});

/**
 * Machines deleted at sinceMs or later (ms), oldest deletion first, as forHost shows them. For the
 * backstop job, which deletes again a machine that the machine provider still has.
 */
export const recentlyDeleted = internalQuery({
  args: { sinceMs: z.number() },
  returns: z.array(hostV),
  handler: async (ctx, a) => {
    const rows = await ctx.db.many<Machine>(
      sql`select * from machines where deleted_at >= ${a.sinceMs} order by deleted_at, id`,
    );
    return rows.map(hostView);
  },
});

/**
 * Records the machine's first signed heartbeat, after which its bootstrap metadata is removed.
 * A machine already enrolled keeps its first time.
 */
export const markEnrolled = internalMutation({
  args: { machineId: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const changed = await ctx.db.exec(
      sql`update machines set enrolled_at = ${Date.now()}
          where machine_id = ${a.machineId} and enrolled_at is null`,
    );
    if (changed > 0) ctx.changed(peopleTopic());
    return null;
  },
});

/**
 * Marks a machine deleted. Its sessions keep it as their machine and can no longer run, and its
 * owner may get a new machine. A machine already deleted keeps its first time. The audit log
 * names the signed-in person who deleted it, or system when the call has no identity.
 */
export const markDeleted = internalMutation({
  args: { machineId: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const deleted = await ctx.db.many<Pick<Machine, "name" | "owner">>(
      sql`update machines set deleted_at = ${Date.now()}
          where machine_id = ${a.machineId} and deleted_at is null
          returning name, owner`,
    );
    const machine = deleted[0];
    if (machine) {
      const person = await viewerPerson(ctx);
      await audit(ctx, {
        actor: person ? `user:${person.handle}` : "system",
        action: "machine.deleted",
        target: `machine:${a.machineId}`,
        details: { name: machine.name, owner: machine.owner },
      });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});
