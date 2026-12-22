// People who may sign in, their profile photos, email invitations, and API tokens: person tokens
// (act as you, optionally through a profile such as "claude") and service keys (act as
// service:<name>, with listed access). The invite page itself is in invites.ts.
import { base64urlnopad } from "@scure/base";
import { randomBytes } from "@noble/hashes/utils.js";
import * as z from "zod";

import type { Actor, FileRow, Invite, Person, Token } from "./db/rows";
import { type Db, sql } from "./db/sql";
import { action, internalMutation, internalQuery, type MutationCtx } from "./functions";
import { sendInvite } from "./emails";
import { finishFile, startAnswer } from "./files";
import {
  discard,
  type InviterCache,
  liveStatus,
  newInviteToken,
  revokeInvitesBy,
  rotate,
  store,
  unrotate,
  viewerOwner,
} from "./invites";
import { audit } from "./lib/audit";
import { endSessions } from "./lib/authUsers";
import { can, type Caller, viewerCaller } from "./lib/caller";
import { emailConfig } from "./lib/email";
import { fail } from "./lib/errors";
import { FileMissing } from "./lib/fileStore";
import { FILE_LIMITS, normalizeType, PHOTO_TYPES } from "./lib/fileRules";
import {
  checkSize,
  fileNotFound,
  fileRow,
  fileStore,
  previewKeyOf,
  purgeFiles,
  startRow,
} from "./lib/files";
import {
  internalViewerMutation,
  internalViewerQuery,
  viewerMutation,
  viewerQuery,
} from "./lib/functions";
import { sha256Hex } from "./lib/hash";
import { stopRunsOf } from "./lib/taskRuns";
import { dropMemberships, liveServiceKey } from "./lib/members";
import {
  insertPersonRow,
  isUndeliverable,
  listedOn,
  normalizeEmail,
  personName,
  refuseLoadTestPerson,
} from "./lib/people";
import { CropOutsideImage, isFinalPreviewError, renderPreview } from "./lib/previews";
import { channelScope } from "./lib/validate";
import { isTaskScope } from "./lib/scope";
import { grantEntry, permission, startUploadResultV } from "./lib/validators";
import { boardTopic, peopleTopic } from "./realtime";

const role = z.union([z.literal("owner"), z.literal("member")]);

/** Adds a person row for a Better Auth user. Returns the handle. */
export const insertPerson = internalMutation({
  args: { authUserId: z.string(), email: z.string(), name: z.string(), role },
  returns: z.string(),
  handler: async (ctx, a) => {
    const handle = await insertPersonRow(ctx.db, a);
    ctx.changed(peopleTopic());
    return handle;
  },
});

export const personByEmail = internalQuery({
  args: { email: z.string() },
  returns: z.union([z.null(), z.strictObject({ handle: z.string(), role })]),
  handler: async (ctx, a) => {
    const p = await ctx.db.maybe<Pick<Person, "handle" | "role">>(
      sql`select handle, role from people where email = ${a.email.toLowerCase()}`,
    );
    return p ? { handle: p.handle, role: p.role } : null;
  },
});

/**
 * People with access. Owners also see emails and disabled people (with disabledAt). Load-test
 * people (lib/people.ts listedOn) are never listed: Settings is one page for every board.
 */
export const list = viewerQuery({
  args: {},
  returns: z.array(
    z.strictObject({
      handle: z.string(),
      name: z.string(),
      email: z.union([z.string(), z.null()]),
      role,
      createdAt: z.number(),
      disabledAt: z.number().optional(),
      lastSeenAt: z.number().optional(),
    }),
  ),
  handler: async (ctx) => {
    const people = await ctx.db.many<Person>(
      sql`select * from people p where ${listedOn(null)} order by created_at, id limit 500`,
    );
    const owner = ctx.caller.role === "owner";
    const actors = await ctx.db.many<Pick<Actor, "actor" | "lastSeenAt">>(
      sql`select actor, last_seen_at from actors
          where actor = any(${people.map((p) => `user:${p.handle}`)}::text[])`,
    );
    const lastSeen = new Map(actors.map((a) => [a.actor, a.lastSeenAt]));
    const rows = [];
    for (const p of people) {
      if (p.disabledAt !== null && !owner) continue;
      const seenAt = lastSeen.get(`user:${p.handle}`);
      rows.push({
        handle: p.handle,
        name: p.name,
        email: owner ? p.email : null,
        role: p.role,
        createdAt: p.createdAt,
        ...(p.disabledAt !== null ? { disabledAt: p.disabledAt } : {}),
        ...(seenAt !== undefined ? { lastSeenAt: seenAt } : {}),
      });
    }
    return rows;
  },
});

export const setRole = viewerMutation({
  args: { handle: z.string(), role },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners change roles.");
    if (a.handle === ctx.caller.handle) fail("invalid_request", "You cannot change your own role.");
    const p = await ctx.db.maybe<Person>(sql`select * from people where handle = ${a.handle}`);
    if (!p) fail("not_found", `No person @${a.handle}.`);
    refuseLoadTestPerson(p);
    if (p.role === a.role) return null;
    await ctx.db.patch("people", p.id, { role: a.role });
    // An owner who becomes a member can no longer invite: their open invitations stop working.
    const invitesRevoked =
      a.role === "member" ? await revokeInvitesBy(ctx.db, `user:${p.handle}`, Date.now()) : 0;
    await audit(ctx, {
      actor: ctx.caller.actor,
      action: "person.role_changed",
      target: `user:${p.handle}`,
      details: { from: p.role, to: a.role, invitesRevoked },
    });
    ctx.changed(peopleTopic());
    return null;
  },
});

/**
 * Changes a person's display name: yours (no principal, or your own), or anyone's for a board
 * owner. principal is user:<handle>. The same rule as invitations: 1 to 100 characters.
 */
export const setName = viewerMutation({
  args: { name: z.string(), principal: z.string().optional() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const name = personName(a.name);
    const target = a.principal?.trim() || ctx.caller.principal;
    if (target !== ctx.caller.principal && ctx.caller.role !== "owner") {
      fail("forbidden", "Only owners change someone else's name.");
    }
    if (!target.startsWith("user:")) fail("invalid_request", "Only people have a name to change.");
    const p = await ctx.db.maybe<Person>(
      sql`select * from people where handle = ${target.slice("user:".length)}`,
    );
    if (!p) fail("not_found", `No person ${target}.`);
    refuseLoadTestPerson(p);
    if (p.name !== name) {
      await ctx.db.patch("people", p.id, { name });
      // Only an owner renaming someone else is an admin action.
      if (target !== ctx.caller.principal) {
        await audit(ctx, {
          actor: ctx.caller.actor,
          action: "person.renamed",
          target,
          details: { from: p.name, to: name },
        });
      }
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

/**
 * Owners take away (or give back) a person's access. Their tokens stop working too. Disabling
 * also signs them out everywhere (their Better Auth sessions are deleted, so giving access back
 * never revives an old session) and withdraws the invitations they sent.
 */
export const setDisabled = viewerMutation({
  args: { handle: z.string(), disabled: z.boolean() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners disable people.");
    if (a.handle === ctx.caller.handle) fail("invalid_request", "You cannot disable yourself.");
    const p = await ctx.db.maybe<Person>(sql`select * from people where handle = ${a.handle}`);
    if (!p) fail("not_found", `No person @${a.handle}.`);
    refuseLoadTestPerson(p);
    if (a.disabled && p.disabledAt === null) {
      const now = Date.now();
      await ctx.db.patch("people", p.id, { disabledAt: now });
      const invitesRevoked = await revokeInvitesBy(ctx.db, `user:${p.handle}`, now);
      const sessionsEnded = await endSessions(ctx.db, p.authUserId);
      // Their task runs stop too: a run acts as its sender (D150).
      const runsStopped = await stopRunsOf(ctx, `user:${p.handle}`);
      await audit(ctx, {
        actor: ctx.caller.actor,
        action: "person.disabled",
        target: `user:${p.handle}`,
        details: { invitesRevoked, sessionsEnded, ...(runsStopped > 0 ? { runsStopped } : {}) },
      });
      ctx.changed(peopleTopic());
    } else if (!a.disabled && p.disabledAt !== null) {
      await ctx.db.patch("people", p.id, { disabledAt: null });
      await audit(ctx, {
        actor: ctx.caller.actor,
        action: "person.restored",
        target: `user:${p.handle}`,
      });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

// ---------- profile photos ----------
//
// A person's photo is a file with purpose avatar (no board), named by people.avatar_file. Only
// the person changes their own photo (Proposed). The browser uploads the original with the same
// three steps as an attachment: startPhoto (the upload start), the post to S3, then setPhoto,
// which runs the upload finish and makes the 256 × 256 preview with the person's crop before it
// answers, then deletes the original: only the crop is kept, so no one reads the rest of the
// picture or its EXIF data (a phone photo's location). The session file route serves the preview
// (and nothing else of a photo), cached for a year: a new photo is a new file. A disabled
// person's photo is hidden until they are restored (Proposed). Load-test people have no photos.

const PHOTO_TYPE_PROBLEM = "Use a PNG, JPEG, WebP or GIF photo.";

/** The signed-in person's row, refused for load-test people (the load-board script owns them). */
async function ownPerson(
  db: Pick<Db, "maybe">,
  caller: Caller,
  lock: "" | "for update" = "",
): Promise<Person> {
  const p = await db.maybe<Person>(
    sql`select * from people where handle = ${caller.handle} ${sql.raw(lock)}`,
  );
  if (!p || caller.kind !== "person") fail("forbidden", "Only people have a profile photo.");
  refuseLoadTestPerson(p);
  return p;
}

const startPhotoArgs = {
  name: z.string().max(4_096),
  type: z.string().max(1_024),
  size: z.number(),
  idempotencyKey: z.string().optional(),
};

/** The photo upload start's write: a PNG, JPEG, WebP or GIF of up to 10 MiB, under the caps. */
export const startPhotoRow = internalViewerMutation({
  args: startPhotoArgs,
  isolation: "read committed",
  handler: async (ctx, a) => {
    const person = await ownPerson(ctx.db, ctx.caller);
    if (!PHOTO_TYPES.has(normalizeType(a.type))) fail("unsupported_type", PHOTO_TYPE_PROBLEM);
    const size = checkSize(a.size, FILE_LIMITS.photoBytes, "A photo can be up to 10 MB.");
    return await startRow(ctx, {
      purpose: "avatar",
      board: null,
      keyPrefix: `avatar/${person.id}`,
      route: "people.startPhoto",
      name: a.name,
      type: a.type,
      size,
      idempotencyKey: a.idempotencyKey,
    });
  },
});

/**
 * Starts uploading a profile photo: the upload start for a PNG, JPEG, WebP or GIF of up to 10 MB.
 * The same answer as files.startUpload; the browser then posts the photo to S3 and calls setPhoto.
 */
export const startPhoto = action({
  args: startPhotoArgs,
  returns: startUploadResultV,
  handler: async (ctx, a) => {
    fileStore();
    const { file, replayed } = await ctx.runMutation(startPhotoRow, a);
    return await startAnswer(file, replayed);
  },
});

/** The caller's own photo upload, and whether it is already their photo. */
export const photoForSet = internalViewerQuery({
  args: { id: z.string() },
  handler: async (ctx, a): Promise<{ file: FileRow; current: boolean }> => {
    const person = await ownPerson(ctx.db, ctx.caller);
    const file = await fileRow(ctx.db, a.id);
    if (!file || file.principal !== ctx.caller.principal || file.purpose !== "avatar") {
      fileNotFound(a.id);
    }
    return { file, current: person.avatarFile === file.id };
  },
});

/**
 * Retires a photo that is no longer anyone's: deleted now, its objects removed after the write
 * commits (or by the minute job).
 */
async function retirePhoto(ctx: MutationCtx, id: string | null): Promise<void> {
  if (id === null) return;
  const gone = await ctx.db.exec(
    sql`update files set state = 'deleted', deleted_at = ${Date.now()}::bigint
        where id = ${id} and purpose = 'avatar' and state = 'ready'`,
  );
  if (gone > 0) ctx.after(() => purgeFiles([id]));
}

/**
 * setPhoto's write, after the preview is in S3: locks the person and the file, stores the
 * preview's facts, makes the file the person's photo, and deletes the old one. A file the
 * one-day cleanup deleted meanwhile gets purged_at cleared, so the purge job also removes the
 * preview just made, and answers expired.
 */
export const setPhotoRow = internalViewerMutation({
  args: {
    id: z.string(),
    previewKey: z.string(),
    placeholder: z.string(),
    animated: z.boolean(),
    hasAlpha: z.boolean(),
    width: z.number(),
    height: z.number(),
  },
  handler: async (ctx, a): Promise<"set" | "same" | "expired"> => {
    const person = await ownPerson(ctx.db, ctx.caller, "for update");
    const file = await fileRow(ctx.db, a.id, "for update");
    if (!file || file.principal !== ctx.caller.principal || file.purpose !== "avatar") {
      fileNotFound(a.id);
    }
    if (file.state === "deleted") {
      await ctx.db.exec(
        sql`update files set purged_at = null,
              deleted_at = greatest(coalesce(deleted_at, 0) + 1, ${Date.now()}::bigint)
            where id = ${file.id}`,
      );
      return "expired";
    }
    if (file.state !== "ready") fail("upload_incomplete", "The photo isn't uploaded yet.");
    if (person.avatarFile === file.id) return "same";
    await ctx.db.exec(
      sql`update files set preview_state = 'ready', preview_key = ${a.previewKey},
            placeholder = ${a.placeholder}, animated = ${a.animated}, has_alpha = ${a.hasAlpha},
            width = coalesce(width, ${a.width}::int), height = coalesce(height, ${a.height}::int)
          where id = ${file.id}`,
    );
    await ctx.db.patch("people", person.id, { avatarFile: file.id });
    await retirePhoto(ctx, person.avatarFile);
    ctx.changed(peopleTopic());
    return "set";
  },
});

/**
 * Deletes a photo upload setPhoto refused (not a photo, or unreadable), unless it became the
 * person's photo meanwhile.
 */
export const dropPhotoUploadRow = internalViewerMutation({
  args: { id: z.string() },
  handler: async (ctx, a): Promise<void> => {
    const person = await ownPerson(ctx.db, ctx.caller, "for update");
    const file = await fileRow(ctx.db, a.id, "for update");
    if (!file || file.principal !== ctx.caller.principal || person.avatarFile === file.id) return;
    await retirePhoto(ctx, file.id);
  },
});

/** removePhoto's write: the person has no photo any more, and the old one is deleted. */
export const removePhotoRow = internalViewerMutation({
  args: {},
  handler: async (ctx): Promise<void> => {
    const person = await ownPerson(ctx.db, ctx.caller, "for update");
    if (person.avatarFile === null) return;
    await ctx.db.patch("people", person.id, { avatarFile: null });
    await retirePhoto(ctx, person.avatarFile);
    ctx.changed(peopleTopic());
  },
});

/**
 * A square of the photo, in the pixels of the image after its EXIF rotation: at least 64, or the
 * photo's short side when that is smaller (renderPreview checks it against the image).
 */
const cropV = z.strictObject({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  size: z.number().int().min(1),
});

/**
 * Sets or removes your profile photo. `file` is an upload from startPhoto that was posted to S3:
 * this runs its upload finish (the checked type must be a PNG, JPEG, WebP or GIF), makes its
 * 256 × 256 preview from `crop` (or around the most interesting part without one) before it
 * answers, makes it your photo, deletes the original (only the crop is kept) and deletes the old
 * photo. An animated image becomes a still photo. An upload it refuses is deleted. null removes
 * your photo. Only you change your own photo; open tabs hear of it on the people channel.
 */
export const setPhoto = action({
  args: { file: z.string().nullable(), crop: cropV.optional() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (a.file === null) {
      await ctx.runMutation(removePhotoRow, {});
      return null;
    }
    const store = fileStore();
    const loaded = await ctx.runQuery(photoForSet, { id: a.file });
    // Setting the photo you already have changes nothing (a retry after a lost answer).
    if (loaded.current) return null;
    const file = await finishFile(ctx, loaded.file);
    const refuse = async (message: string): Promise<never> => {
      await ctx.runMutation(dropPhotoUploadRow, { id: file.id });
      fail("unsupported_type", message);
    };
    if (!PHOTO_TYPES.has(file.type ?? "")) await refuse(PHOTO_TYPE_PROBLEM);
    let preview: Awaited<ReturnType<typeof renderPreview>>;
    try {
      preview = await renderPreview(await store.get(file.key), {
        purpose: "avatar",
        crop: a.crop,
      });
    } catch (error) {
      if (error instanceof CropOutsideImage) {
        fail(
          "invalid_request",
          "The crop must be a square inside the photo, at least 64 pixels or the photo's short side.",
        );
      }
      if (isFinalPreviewError(error)) {
        await refuse("This photo can't be read. Use a smaller PNG, JPEG, WebP or GIF.");
      }
      // A call that raced another with the same upload: the other made it the photo and deleted
      // the original.
      if (
        error instanceof FileMissing &&
        (await ctx.runQuery(photoForSet, { id: a.file })).current
      ) {
        return null;
      }
      throw error;
    }
    const previewKey = previewKeyOf(file.id);
    await store.put(previewKey, preview.bytes, "image/webp");
    const saved = await ctx.runMutation(setPhotoRow, {
      id: file.id,
      previewKey,
      placeholder: preview.placeholder,
      animated: preview.animated,
      hasAlpha: preview.hasAlpha,
      width: preview.width,
      height: preview.height,
    });
    if (saved === "expired") fail("upload_expired", "This upload expired. Start it again.");
    // Only the crop is kept. A failed delete leaves the original unreadable (the file routes serve
    // a photo only as its preview) until the photo is replaced or removed, when the purge takes it.
    if (saved === "set") {
      await store.remove([file.key]).catch((error: unknown) => {
        console.warn(`Deleting the original of photo ${file.id} failed`, error);
      });
    }
    return null;
  },
});

/**
 * Who has a profile photo: the file ID by principal (user:<handle>), for every person with a
 * photo ready to show. Disabled people are left out, so an owner who disables someone also hides
 * their photo everywhere until they are restored (Proposed). Load-test people are left out, and a
 * load-test person gets none (they may read only their own board's people's photos, and those
 * have none).
 */
export const photos = viewerQuery({
  args: {},
  returns: z.strictObject({ photos: z.record(z.string(), z.string()) }),
  handler: async (ctx) => {
    if (ctx.caller.loadBoardId) return { photos: {} };
    const rows = await ctx.db.many<{ handle: string; avatarFile: string }>(
      sql`select p.handle, p.avatar_file from people p
          join files f on f.id = p.avatar_file
          where ${listedOn(null)} and p.disabled_at is null
            and f.state = 'ready' and f.preview_state = 'ready'
          order by p.handle`,
    );
    return { photos: Object.fromEntries(rows.map((r) => [`user:${r.handle}`, r.avatarFile])) };
  },
});

// ---------- invitations ----------

/**
 * Invites an email (owners only). Sends a link to /invite/<token> that works once, for 7 days.
 * Inviting an email again replaces its pending invite. Fails when the email already has access.
 */
export const invite = action({
  args: { email: z.string(), role },
  returns: z.strictObject({ id: z.string(), email: z.string(), expiresAt: z.number() }),
  handler: async (ctx, a): Promise<{ id: string; email: string; expiresAt: number }> => {
    const owner: { principal: string; name: string } = await ctx.runQuery(viewerOwner, {});
    const email = normalizeEmail(a.email);
    if (isUndeliverable(email)) {
      fail("invalid_request", "Addresses under .invalid never receive email.");
    }
    emailConfig();
    const token = newInviteToken();
    const stored: { id: string; expiresAt: number; replaced: string[]; at: number } =
      await ctx.runMutation(store, {
        email,
        role: a.role,
        tokenHash: sha256Hex(token),
        invitedBy: owner.principal,
        invitedByName: owner.name,
      });
    try {
      await ctx.runAction(sendInvite, {
        email,
        token,
        invitedByName: owner.name,
        role: a.role,
      });
    } catch (error) {
      await ctx.runMutation(discard, {
        id: stored.id,
        restore: stored.replaced,
        at: stored.at,
      });
      throw error;
    }
    return { id: stored.id, email, expiresAt: stored.expiresAt };
  },
});

const inviteRowV = z.strictObject({
  id: z.string(),
  email: z.string(),
  role,
  invitedBy: z.string(),
  invitedByName: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  lastSentAt: z.number(),
  acceptedAt: z.union([z.number(), z.null()]),
  status: z.union([z.literal("pending"), z.literal("accepted"), z.literal("expired")]),
});

/** Most open invitations (pending or expired) the owner's list shows. */
const LIST_OPEN = 200;
/** Most accepted invitations it shows, newest first. */
const LIST_ACCEPTED = 100;

/**
 * The owner's list of invitations, newest first: every open one (pending or expired, read
 * through an index that skips withdrawn and used ones, so history never pushes them out),
 * then the newest accepted ones. Withdrawn invitations are left out.
 */
export const invites = viewerQuery({
  args: {},
  returns: z.array(inviteRowV),
  handler: async (ctx) => {
    if (ctx.caller.role !== "owner") return [];
    const [open, accepted] = await Promise.all([
      ctx.db.many<Invite>(
        sql`select * from invites where accepted_at is null and revoked_at is null
            order by created_at desc, id desc limit ${LIST_OPEN}`,
      ),
      ctx.db.many<Invite>(
        sql`select * from invites where accepted_at > 0
            order by accepted_at desc, created_at desc, id desc limit ${LIST_ACCEPTED}`,
      ),
    ]);
    const now = Date.now();
    const inviters: InviterCache = new Map();
    const out = [];
    for (const i of [...open, ...accepted]) {
      const status = await liveStatus(ctx.db, i, now, inviters);
      if (status === "revoked") continue;
      out.push({
        id: i.id,
        email: i.email,
        role: i.role,
        invitedBy: i.invitedBy,
        invitedByName: i.invitedByName,
        createdAt: i.createdAt,
        expiresAt: i.expiresAt,
        lastSentAt: i.lastSentAt,
        acceptedAt: i.acceptedAt,
        status:
          status === "used"
            ? ("accepted" as const)
            : status === "expired"
              ? ("expired" as const)
              : ("pending" as const),
      });
    }
    return out.sort((x, y) => y.createdAt - x.createdAt);
  },
});

/** Withdraws a pending or expired invitation (owners only). Its link stops working. */
export const revokeInvite = viewerMutation({
  args: { id: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners withdraw invitations.");
    const i = await ctx.db.get("invites", a.id);
    if (!i) fail("invite_not_found", "No such invitation.");
    if (i.acceptedAt !== null) fail("invite_used", "This invitation was already used.");
    if (i.revokedAt === null) {
      await ctx.db.patch("invites", i.id, { revokedAt: Date.now() });
      await audit(ctx, {
        actor: ctx.caller.actor,
        action: "invite.revoked",
        target: `invite:${i.id}`,
        details: { email: i.email, role: i.role },
      });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

/** Sends an invitation again with a new link and a new 7-day expiry (owners only). */
export const resendInvite = action({
  args: { id: z.string() },
  returns: z.strictObject({ id: z.string(), email: z.string(), expiresAt: z.number() }),
  handler: async (ctx, a): Promise<{ id: string; email: string; expiresAt: number }> => {
    await ctx.runQuery(viewerOwner, {});
    emailConfig();
    const token = newInviteToken();
    const rotated: {
      email: string;
      role: "owner" | "member";
      invitedByName: string;
      expiresAt: number;
      previous: { tokenHash: string; expiresAt: number; lastSentAt: number };
    } = await ctx.runMutation(rotate, { id: a.id, tokenHash: sha256Hex(token) });
    try {
      await ctx.runAction(sendInvite, {
        email: rotated.email,
        token,
        invitedByName: rotated.invitedByName,
        role: rotated.role,
      });
    } catch (error) {
      await ctx.runMutation(unrotate, {
        id: a.id,
        tokenHash: sha256Hex(token),
        previous: rotated.previous,
      });
      throw error;
    }
    return { id: a.id, email: rotated.email, expiresAt: rotated.expiresAt };
  },
});

// ---------- tokens ----------

const tokenV = z.strictObject({
  id: z.string(),
  kind: z.union([z.literal("person"), z.literal("service")]),
  name: z.string(),
  principal: z.string(),
  hint: z.string(),
  can: z.union([z.array(grantEntry), z.null()]),
  createdBy: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.union([z.number(), z.null()]),
  revokedAt: z.union([z.number(), z.null()]),
});

export const tokens = viewerQuery({
  args: {},
  returns: z.array(tokenV),
  handler: async (ctx) => {
    const mine = await ctx.db.many<Token>(
      sql`select * from tokens where principal = ${ctx.caller.principal} and kind <> 'task'
          order by created_at, id limit 200`,
    );
    const services =
      ctx.caller.role === "owner"
        ? await ctx.db.many<Token>(
            sql`select * from tokens where kind = 'service' order by created_at, id limit 200`,
          )
        : [];
    return [...mine, ...services].map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      principal: t.principal,
      hint: t.hint,
      can: t.can,
      createdBy: t.createdBy,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt,
      revokedAt: t.revokedAt,
    }));
  },
});

export const storeToken = internalMutation({
  args: {
    kind: z.union([z.literal("person"), z.literal("service")]),
    name: z.string(),
    can: z.array(grantEntry).optional(),
    hash: z.string(),
    hint: z.string(),
  },
  returns: z.strictObject({ principal: z.string() }),
  handler: async (ctx, a) => {
    const caller = await viewerCaller(ctx);
    const name = a.name.trim();
    if (name.length < 1 || name.length > 64)
      fail("invalid_request", "A token name is 1 to 64 characters.");
    let principal = caller.principal;
    if (a.kind === "service") {
      if (!can(caller, null, "manage")) fail("forbidden", "Only owners create service keys.");
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) {
        fail(
          "invalid_request",
          "A service name is lowercase letters, digits and hyphens, a letter first.",
        );
      }
      principal = `service:${name}`;
      const active = await ctx.db.many<Pick<Token, "revokedAt">>(
        sql`select revoked_at from tokens where principal = ${principal}
            order by created_at, id limit 50`,
      );
      if (active.some((t) => !t.revokedAt))
        fail("conflict", `service:${name} already has a live key.`);
      for (const g of a.can ?? [])
        if (g.channel !== "*" && !isTaskScope(g.channel)) channelScope(g.channel);
    }
    const stored = await ctx.db.insert("tokens", {
      kind: a.kind,
      name,
      principal,
      hash: a.hash,
      hint: a.hint,
      can: a.kind === "service" ? (a.can ?? []) : null,
      createdBy: caller.actor,
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
    // Never the token or its hash: the last 4 characters (hint) are what Settings shows.
    await audit(ctx, {
      actor: caller.actor,
      action: "token.created",
      target: `token:${stored.id}`,
      details: {
        kind: a.kind,
        name,
        principal,
        hint: a.hint,
        ...(a.kind === "service" ? { can: stored.can } : {}),
      },
    });
    ctx.changed(peopleTopic());
    return { principal };
  },
});

/** Makes a token and shows it once. Only its SHA-256 is stored. */
export const createToken = action({
  args: {
    kind: z.union([z.literal("person"), z.literal("service")]),
    name: z.string(),
    can: z.array(z.strictObject({ channel: z.string(), can: z.array(permission) })).optional(),
  },
  returns: z.strictObject({ token: z.string(), principal: z.string() }),
  handler: async (ctx, a): Promise<{ token: string; principal: string }> => {
    const token = `${a.kind === "person" ? "fpt" : "fsk"}_${base64urlnopad.encode(randomBytes(32))}`;
    const { principal } = await ctx.runMutation(storeToken, {
      kind: a.kind,
      name: a.name,
      ...(a.can ? { can: a.can } : {}),
      hash: sha256Hex(token),
      hint: token.slice(-4),
    });
    return { token, principal };
  },
});

export const revokeToken = viewerMutation({
  args: { id: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const t = await ctx.db.get("tokens", a.id);
    if (!t) fail("not_found", "No such token.");
    const allowed =
      t.principal === ctx.caller.principal || (t.kind === "service" && ctx.caller.role === "owner");
    if (!allowed) fail("forbidden", "You cannot revoke this token.");
    if (t.revokedAt) return null;
    const now = Date.now();
    await ctx.db.patch("tokens", t.id, { revokedAt: now });
    await audit(ctx, {
      actor: ctx.caller.actor,
      action: "token.revoked",
      target: `token:${t.id}`,
      details: { kind: t.kind, name: t.name, principal: t.principal, hint: t.hint },
    });
    ctx.changed(peopleTopic());
    // A service with no live key leaves every channel. A new key for the same name must be
    // added to channels again, so a re-made key never inherits private channels.
    if (t.kind === "service" && !(await liveServiceKey(ctx.db, t.principal))) {
      // Every page in this transaction, so the revoke and the cleanup commit together.
      let cursor: string | null = null;
      do {
        cursor = await dropPage(ctx, t.principal, now + 1, cursor);
      } while (cursor !== null);
    }
    return null;
  },
});

/**
 * Removes one page of a principal's channel memberships added before `before`, and tells the
 * boards they were on. Returns the cursor of the next page, or null when none is left.
 */
async function dropPage(
  ctx: MutationCtx,
  principal: string,
  before: number,
  cursor: string | null,
): Promise<string | null> {
  const boards = await ctx.db.many<{ key: string }>(
    sql`select distinct b.key from channel_members m join boards b on b.id = m.board_id
        where m.principal = ${principal} and m.added_at < ${before}`,
  );
  const next = await dropMemberships(ctx.db, principal, before, cursor);
  for (const board of boards) ctx.changed(boardTopic(board.key));
  return next;
}
