// Code servers and cloud accounts: who may add, change and pair with a server, what a new one
// gets when nothing is chosen, its limits, when a server counts as ready, what a failed setup
// says, how pairing asks the server, and what deleting one does. Google Cloud and the server's
// helper are faked.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CODE_SERVER_BOOTSTRAP } from "./lib/codeServerBootstrap";
import { seal } from "./lib/secrets";
import { addBoard, addPerson, newTest, type Test } from "./test.setup";

// The first test loads Google's client library, which takes seconds when every suite runs at once.
vi.setConfig({ testTimeout: 30_000 });

const fakes = vi.hoisted(() => ({
  listCalls: 0,
  refuseKey: false,
  /** The VM's state in Google Cloud, and the phase and the line its setup reports. */
  vmStatus: "RUNNING",
  phase: "installing",
  progress: "Installing Node",
  /** What the server's helper says at /__factory/health; null when it does not answer. */
  health: null as null | { ok: boolean; server: boolean; setup?: boolean },
  /** What the helper does with a GitHub sign-out. */
  signOut: (_init: RequestInit): Response | Promise<Response> =>
    new Response(JSON.stringify({ account: { status: "signed_out" } }), { status: 200 }),
  signOuts: [] as RequestInit[],
  /** What the helper answers when it is asked for a pairing token. */
  pair: (): Response | Promise<Response> =>
    new Response(JSON.stringify({ token: "one-time-token" }), { status: 200 }),
  /** Every call to the helper and every delete in Google Cloud, in the order they happened. */
  events: [] as string[],
  /** What each call to the helper was made with, in the same order. */
  inits: [] as RequestInit[],
}));

vi.mock("./lib/gcp", async (importOriginal) => {
  const real = await importOriginal<typeof import("./lib/gcp")>();
  return {
    ...real,
    clients: () => ({
      project: "test-project",
      instances: {
        list: async () => {
          fakes.listCalls++;
          if (fakes.refuseKey)
            throw new Error("7 PERMISSION_DENIED: Required 'compute.instances.list'");
          return [[]];
        },
        get: async () => [{ status: fakes.vmStatus }],
        getGuestAttributes: async () => [
          {
            queryValue: {
              items: [
                { key: "status", value: fakes.phase },
                { key: "message", value: fakes.progress },
              ],
            },
          },
        ],
        insert: async () => [{ name: "operation-0", status: "DONE" }],
        start: async () => [{ name: "operation-4", status: "DONE" }],
        delete: async (request: { instance: string }) => {
          fakes.events.push(`delete the machine ${request.instance}`);
          return [{ name: "operation-1", status: "DONE" }];
        },
      },
      addresses: {
        insert: async () => [{ name: "operation-3", status: "DONE" }],
        get: async () => [{ address: "203.0.113.7" }],
        delete: async (request: { address: string }) => {
          fakes.events.push(`delete the address ${request.address}`);
          return [{ name: "operation-2", status: "DONE" }];
        },
      },
      firewalls: { get: async () => [{}] },
      wait: async () => {},
    }),
  };
});

const KEY = JSON.stringify({
  type: "service_account",
  project_id: "test-project",
  client_email: "factory-admin@test-project.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("FACTORY_SECRETS_KEY", Buffer.alloc(32, 7).toString("base64"));
  fakes.listCalls = 0;
  fakes.refuseKey = false;
  fakes.vmStatus = "RUNNING";
  fakes.phase = "installing";
  fakes.progress = "Installing Node";
  fakes.health = null;
  fakes.signOut = () =>
    new Response(JSON.stringify({ account: { status: "signed_out" } }), { status: 200 });
  fakes.signOuts = [];
  fakes.pair = () => new Response(JSON.stringify({ token: "one-time-token" }), { status: 200 });
  fakes.events = [];
  fakes.inits = [];
  // The server's helper: its health, its pairing tokens, and the GitHub sign-out a delete asks for.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    fakes.events.push(`${init.method ?? "GET"} ${url}`);
    fakes.inits.push(init);
    if (url.endsWith("/__factory/health")) {
      if (!fakes.health) throw new TypeError("fetch failed");
      return new Response(JSON.stringify(fakes.health), { status: 200 });
    }
    if (url.endsWith("/__factory/accounts/github/logout")) {
      fakes.signOuts.push(init);
      return await fakes.signOut(init);
    }
    if (url.endsWith("/__factory/pair")) return await fakes.pair();
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) return (error.data as { code: string }).code;
    throw error;
  }
  return "ok";
}

async function setup() {
  const t = newTest();
  await addBoard(t);
  const owner = await addPerson(t, "olive", "owner");
  const ann = await addPerson(t, "ann");
  const bob = await addPerson(t, "bob");
  return { t, owner, ann, bob };
}

async function addAccount(
  owner: ReturnType<Test["withIdentity"]>,
  name = "Birdwatch AI",
  zone = "us-central1-a",
) {
  return await owner.action(api.codeServersNode.addCloudAccount, { name, keyJson: KEY, zone });
}

test("only owners add cloud accounts, and the key is checked, kept sealed and never returned", async () => {
  const { t, owner, ann } = await setup();
  expect(await code(addAccount(ann))).toBe("forbidden");
  expect(
    await code(
      owner.action(api.codeServersNode.addCloudAccount, {
        name: "x",
        keyJson: "{}",
        zone: "us-central1-a",
      }),
    ),
  ).toBe("invalid_request");
  fakes.refuseKey = true;
  expect(await code(addAccount(owner))).toBe("cloud_error");
  fakes.refuseKey = false;

  const id = await addAccount(owner);
  expect(fakes.listCalls).toBe(2);
  const stored = await t.run(async (ctx) => ctx.db.get(id));
  expect(stored?.keyCipher.startsWith("v1.")).toBe(true);
  expect(stored?.keyCipher).not.toContain("PRIVATE KEY");

  const listed = await ann.query(api.codeServers.cloudAccounts, {});
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({ projectId: "test-project", zone: "us-central1-a", servers: 0 });
  expect(JSON.stringify(listed)).not.toContain("keyCipher");
});

test("a new server is checked, limited to five per person, and starts in the creating state", async () => {
  const { owner, ann } = await setup();
  const cloudAccountId = await addAccount(owner);
  const base = { cloudAccountId, machineType: "e2-standard-4", diskGb: 100 };
  expect(await code(ann.mutation(api.codeServers.create, { ...base, name: " " }))).toBe(
    "invalid_request",
  );
  expect(
    await code(
      ann.mutation(api.codeServers.create, { ...base, name: "a", machineType: "n2-highmem-96" }),
    ),
  ).toBe("invalid_request");
  expect(await code(ann.mutation(api.codeServers.create, { ...base, name: "a", diskGb: 10 }))).toBe(
    "invalid_request",
  );

  for (let i = 1; i <= 5; i++)
    await ann.mutation(api.codeServers.create, { ...base, name: `Ann's box ${i}` });
  expect(await code(ann.mutation(api.codeServers.create, { ...base, name: "sixth" }))).toBe(
    "conflict",
  );

  const mine = await ann.query(api.codeServers.list, {});
  expect(mine).toHaveLength(5);
  expect(mine[0]).toMatchObject({ name: "Ann's box 1", status: "creating", mine: true, url: null });
});

test("one click adds a server: the person's handle, e2-standard-2, 100 GB and the oldest cloud account", async () => {
  const { t, owner, ann } = await setup();
  await addAccount(owner);
  const newer = await addAccount(owner, "Another project", "europe-west1-b");
  // The list comes oldest first: the Cloud accounts page marks its first row as the one used.
  expect((await ann.query(api.codeServers.cloudAccounts, {})).map((a) => a.name)).toEqual([
    "Birdwatch AI",
    "Another project",
  ]);

  await ann.mutation(api.codeServers.create, {});
  // A cloud account that is named wins over the oldest one.
  await ann.mutation(api.codeServers.create, { cloudAccountId: newer });
  expect(await ann.query(api.codeServers.list, {})).toMatchObject([
    {
      name: "ann",
      machineType: "e2-standard-2",
      diskGb: 100,
      cloudAccount: "Birdwatch AI",
      zone: "us-central1-a",
      status: "creating",
      mine: true,
    },
    { name: "ann-2", cloudAccount: "Another project", zone: "europe-west1-b" },
  ]);
  const queued = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
  expect(queued.map((f) => f.name)).toEqual([
    "codeServersNode:provision",
    "codeServersNode:provision",
  ]);
});

test("one-click servers get names of their own, and the limit of five still holds", async () => {
  const { t, owner, ann, bob } = await setup();
  await addAccount(owner);
  const nameOf = async (id: Id<"codeServers">) =>
    (await t.run(async (ctx) => ctx.db.get(id)))?.name;

  expect(await nameOf(await ann.mutation(api.codeServers.create, {}))).toBe("ann");
  expect(await nameOf(await ann.mutation(api.codeServers.create, {}))).toBe("ann-2");
  // A name the person typed is taken too, whatever its case.
  await ann.mutation(api.codeServers.create, { name: "ANN-3" });
  expect(await nameOf(await ann.mutation(api.codeServers.create, {}))).toBe("ann-4");
  // Each person's names start from their own handle.
  expect(await nameOf(await bob.mutation(api.codeServers.create, {}))).toBe("bob");
  expect(await nameOf(await ann.mutation(api.codeServers.create, {}))).toBe("ann-5");
  expect(await code(ann.mutation(api.codeServers.create, {}))).toBe("conflict");
});

test("one click needs a cloud account that an owner added first", async () => {
  const { owner, ann } = await setup();
  await expect(ann.mutation(api.codeServers.create, {})).rejects.toMatchObject({
    data: {
      code: "not_configured",
      message: "No cloud account yet. An owner adds one in Settings, Cloud accounts.",
    },
  });
  expect(await ann.query(api.codeServers.list, {})).toEqual([]);
  await addAccount(owner);
  expect(await code(ann.mutation(api.codeServers.create, {}))).toBe("ok");
});

test("values given to create are still checked, and win over the defaults", async () => {
  const { t, owner, ann } = await setup();
  const cloudAccountId = await addAccount(owner);
  const removed = await addAccount(owner, "Removed", "europe-west1-b");
  await owner.mutation(api.codeServers.removeCloudAccount, { id: removed });

  expect(await code(ann.mutation(api.codeServers.create, { name: " " }))).toBe("invalid_request");
  expect(await code(ann.mutation(api.codeServers.create, { name: "x".repeat(41) }))).toBe(
    "invalid_request",
  );
  expect(await code(ann.mutation(api.codeServers.create, { machineType: "n2-highmem-96" }))).toBe(
    "invalid_request",
  );
  expect(await code(ann.mutation(api.codeServers.create, { diskGb: 10 }))).toBe("invalid_request");
  // A cloud account that is named but gone fails; it does not fall back to the oldest one.
  expect(await code(ann.mutation(api.codeServers.create, { cloudAccountId: removed }))).toBe(
    "not_found",
  );
  expect(await ann.query(api.codeServers.list, {})).toEqual([]);

  const id = await ann.mutation(api.codeServers.create, {
    name: "  Big box ",
    machineType: "e2-standard-8",
    diskGb: 200,
  });
  expect(await t.run(async (ctx) => ctx.db.get(id))).toMatchObject({
    name: "Big box",
    machineType: "e2-standard-8",
    diskGb: 200,
    cloudAccountId,
  });
});

test("people see their own servers; owners see everyone's but only the owner of a server may pair", async () => {
  const { t, owner, ann, bob } = await setup();
  const cloudAccountId = await addAccount(owner);
  const id = await ann.mutation(api.codeServers.create, {
    name: "ann",
    cloudAccountId,
    machineType: "e2-standard-2",
    diskGb: 50,
  });
  expect(await bob.query(api.codeServers.list, {})).toEqual([]);
  expect((await owner.query(api.codeServers.list, {}))[0]).toMatchObject({
    mine: false,
    owner: "user:ann",
  });

  expect(await code(bob.mutation(api.codeServers.stop, { id }))).toBe("forbidden");
  expect(await code(ann.action(api.codeServerRemote.pair, { id }))).toBe("conflict");
  await t.mutation(internal.codeServers.patch, { id, status: "ready", ip: "203.0.113.7" });
  expect(await code(owner.action(api.codeServerRemote.pair, { id }))).toBe("forbidden");
  expect(await code(bob.action(api.codeServerRemote.pair, { id }))).toBe("forbidden");
});

test("the owner-only mode refuses a board owner; without it a board owner may act", async () => {
  const { t, owner, ann, bob } = await setup();
  await addAccount(owner);
  const id = await ann.mutation(api.codeServers.create, {});
  const ask = (who: ReturnType<Test["withIdentity"]>, ownerOnly: boolean) =>
    code(who.query(internal.codeServers.forViewer, { id, ownerOnly }));
  expect(await ask(ann, true)).toBe("ok");
  expect(await ask(owner, true)).toBe("forbidden");
  expect(await ask(bob, true)).toBe("forbidden");
  expect(await ask(ann, false)).toBe("ok");
  expect(await ask(owner, false)).toBe("ok");
  expect(await ask(bob, false)).toBe("forbidden");
  expect(await code(t.query(internal.codeServers.forViewer, { id, ownerOnly: true }))).toBe(
    "unauthorized",
  );
});

test("start and stop follow the state; a delete wins over a late update", async () => {
  const { t, owner, ann } = await setup();
  const cloudAccountId = await addAccount(owner);
  const id: Id<"codeServers"> = await ann.mutation(api.codeServers.create, {
    name: "ann",
    cloudAccountId,
    machineType: "e2-standard-4",
    diskGb: 100,
  });
  expect(await code(ann.mutation(api.codeServers.start, { id }))).toBe("conflict");
  await t.mutation(internal.codeServers.patch, { id, status: "ready", ip: "203.0.113.7" });
  await ann.mutation(api.codeServers.stop, { id });
  expect((await ann.query(api.codeServers.list, {}))[0]?.status).toBe("stopping");

  await owner.mutation(api.codeServers.remove, { id });
  const moved = await t.mutation(internal.codeServers.patch, {
    id,
    status: "stopped",
    ifStatus: ["stopping"],
  });
  expect(moved).toBe(false);
  expect((await ann.query(api.codeServers.list, {}))[0]?.status).toBe("deleting");
  expect(
    await code(owner.mutation(api.codeServers.removeCloudAccount, { id: cloudAccountId })),
  ).toBe("conflict");
});

test("deleting a server that is still being created waits for the create to finish", async () => {
  const { t, owner, ann } = await setup();
  const cloudAccountId = await addAccount(owner);
  const id = await ann.mutation(api.codeServers.create, {
    name: "ann",
    cloudAccountId,
    machineType: "e2-standard-4",
    diskGb: 100,
  });
  await ann.mutation(api.codeServers.remove, { id });
  // Only the create is queued; it hands the machine to the delete when it finishes.
  const queued = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
  expect(queued.map((f) => f.name)).toEqual(["codeServersNode:provision"]);
  const moved = await t.mutation(internal.codeServers.patch, {
    id,
    status: "setting_up",
    ifStatus: ["creating"],
  });
  expect(moved).toBe(false);
});

/** A server of ann's with an address and a secret, in the given state. */
async function serverAt(
  t: Test,
  owner: ReturnType<Test["withIdentity"]>,
  ann: ReturnType<Test["withIdentity"]>,
  status: "setting_up" | "starting" | "ready" | "stopped" | "deleting",
) {
  if ((await ann.query(api.codeServers.cloudAccounts, {})).length === 0) await addAccount(owner);
  const id = await ann.mutation(api.codeServers.create, {});
  await t.mutation(internal.codeServers.patch, {
    id,
    status,
    ip: "203.0.113.7",
    pairSecretCipher: seal(SECRET),
  });
  return id;
}

const SECRET = "made-up-pairing-secret";
const HEALTH = "GET https://203.0.113.7/__factory/health";
const PAIR = "POST https://203.0.113.7/__factory/pair";
const SIGN_OUT = "POST https://203.0.113.7/__factory/accounts/github/logout";

test("a new machine's row says that setup takes about 4 minutes", async () => {
  const { t, owner, ann } = await setup();
  await addAccount(owner);
  const id = await ann.mutation(api.codeServers.create, {});
  await t.action(internal.codeServersNode.provision, { id });
  expect(await t.run(async (ctx) => ctx.db.get(id))).toMatchObject({
    status: "setting_up",
    message: "Setting up T3 Code's server (about 4 minutes)",
    ip: "203.0.113.7",
  });
});

async function queuedPolls(t: Test): Promise<number> {
  const queued = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return queued.filter((f) => f.name === "codeServersNode:poll").length;
}

test("poll keeps waiting while this boot's setup has not finished, and turns ready when it has", async () => {
  const { t, owner, ann } = await setup();
  const id = await serverAt(t, owner, ann, "setting_up");
  const row = async () => await t.run(async (ctx) => ctx.db.get(id));

  // T3's server answers, but setup is still running: not ready, and the next poll is queued.
  fakes.health = { ok: true, server: true, setup: false };
  await t.action(internal.codeServersNode.poll, { id });
  expect(await row()).toMatchObject({ status: "setting_up", message: "Installing Node" });
  expect((await row())?.readyAt).toBeUndefined();
  expect(await queuedPolls(t)).toBe(1);

  // Setup has finished, but T3's server does not answer yet: still waiting.
  fakes.health = { ok: true, server: false, setup: true };
  await t.action(internal.codeServersNode.poll, { id });
  expect((await row())?.status).toBe("setting_up");
  expect(await queuedPolls(t)).toBe(2);

  // The helper does not answer at all: still waiting.
  fakes.health = null;
  await t.action(internal.codeServersNode.poll, { id });
  expect((await row())?.status).toBe("setting_up");
  expect(await queuedPolls(t)).toBe(3);

  fakes.health = { ok: true, server: true, setup: true };
  await t.action(internal.codeServersNode.poll, { id });
  expect(await row()).toMatchObject({ status: "ready", readyAt: Date.now() });
  expect((await row())?.message).toBeUndefined();
  // Ready ends the polling.
  expect(await queuedPolls(t)).toBe(3);
  expect(fakes.events).toEqual([HEALTH, HEALTH, HEALTH, HEALTH]);
  // Health needs no secret, and no call to a server follows a redirect.
  for (const init of fakes.inits) {
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).has("authorization")).toBe(false);
  }
});

test("a helper from before the setup field counts as ready when T3's server answers", async () => {
  const { t, owner, ann } = await setup();
  const id = await serverAt(t, owner, ann, "starting");
  const status = async () => (await t.run(async (ctx) => ctx.db.get(id)))?.status;

  fakes.health = { ok: true, server: false };
  await t.action(internal.codeServersNode.poll, { id });
  expect(await status()).toBe("starting");

  fakes.health = { ok: true, server: true };
  await t.action(internal.codeServersNode.poll, { id });
  expect(await status()).toBe("ready");
});

test("refresh reads ready the same way: a running machine still in setup goes back to starting", async () => {
  const { t, owner, ann } = await setup();
  const id = await serverAt(t, owner, ann, "ready");
  const row = async () => await t.run(async (ctx) => ctx.db.get(id));

  fakes.health = { ok: true, server: true, setup: false };
  await ann.action(api.codeServersNode.refresh, { id });
  expect(await row()).toMatchObject({
    status: "starting",
    message: "Waiting for the server to answer",
  });
  expect(await queuedPolls(t)).toBe(1);

  // Refresh, not poll, is what finds it Ready: it turned Ready now, not when it last did.
  await t.mutation(internal.codeServers.patch, { id, readyAt: Date.now() - 86_400_000 });
  fakes.health = { ok: true, server: true, setup: true };
  await ann.action(api.codeServersNode.refresh, { id });
  const turnedReady = Date.now();
  expect(await row()).toMatchObject({ status: "ready", readyAt: turnedReady });

  // A server that is Ready already keeps that time.
  vi.setSystemTime(turnedReady + 60_000);
  await ann.action(api.codeServersNode.refresh, { id });
  expect(await row()).toMatchObject({ status: "ready", readyAt: turnedReady });

  // An old helper sends no setup field: T3's answer alone decides, as before.
  await t.mutation(internal.codeServers.patch, { id, status: "error" });
  fakes.health = { ok: true, server: true };
  await ann.action(api.codeServersNode.refresh, { id });
  expect((await row())?.status).toBe("ready");
});

const SETUP_ERROR = "Setup failed (exit 22) at setup.sh:107: curl";
const SETUP_FAILED = {
  status: "error",
  message: `Setup failed on the machine. Stop this server, then start it, to try again. Details: ${SETUP_ERROR}`,
};

/** Moves the clock on, and runs the background work that falls due. */
async function passTime(t: Test, ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await t.finishInProgressScheduledFunctions();
}

test("a failed setup says to stop the server, then start it, and refresh says so again at once", async () => {
  const { t, owner, ann } = await setup();
  const id = await serverAt(t, owner, ann, "setting_up");
  const row = async () => await t.run(async (ctx) => ctx.db.get(id));

  fakes.phase = "error";
  fakes.progress = SETUP_ERROR;
  await t.action(internal.codeServersNode.poll, { id });
  expect(await row()).toMatchObject(SETUP_FAILED);
  expect(await queuedPolls(t)).toBe(0);

  // Refresh does not start the machine, so the report it finds is this boot's.
  await ann.action(api.codeServersNode.refresh, { id });
  expect((await row())?.status).toBe("starting");
  await passTime(t, 1);
  expect(await row()).toMatchObject(SETUP_FAILED);
});

test("after a start, the last boot's report does not count for 90 s: an old error does not end the wait", async () => {
  const { t, owner, ann } = await setup();
  const id = await serverAt(t, owner, ann, "stopped");
  const row = async () => await t.run(async (ctx) => ctx.db.get(id));
  const start = async () => {
    await ann.mutation(api.codeServers.start, { id });
    await passTime(t, 1); // convex-test runs a mutation's background work 1 ms later
    expect(await row()).toMatchObject({ status: "starting", message: "Booting" });
  };

  // The setup failed on the last boot, and the machine was stopped. Its report is still there.
  fakes.phase = "error";
  fakes.progress = SETUP_ERROR;
  await start();
  for (let polls = 1; polls <= 5; polls++) {
    await passTime(t, 15_000);
    expect(await row(), `poll ${polls}`).toMatchObject({ status: "starting", message: "Booting" });
  }
  // From then on the report is this boot's, and its line shows.
  fakes.phase = "building";
  fakes.progress = "Building the T3 server (08c66ab)";
  await passTime(t, 15_000);
  expect(await row()).toMatchObject({ status: "starting", message: fakes.progress });
  fakes.health = { ok: true, server: true, setup: true };
  await passTime(t, 15_000);
  expect(await row()).toMatchObject({ status: "ready", readyAt: Date.now() });

  // A server whose setup succeeds is Ready as soon as it answers, whatever the old report says.
  fakes.phase = "error";
  fakes.progress = SETUP_ERROR;
  await t.mutation(internal.codeServers.patch, { id, status: "stopped" });
  await start();
  await passTime(t, 15_000);
  expect(await row()).toMatchObject({ status: "ready", readyAt: Date.now() });

  // A setup that fails again is still found, at the first poll after the 90 s.
  fakes.health = null;
  await t.mutation(internal.codeServers.patch, { id, status: "stopped" });
  await start();
  for (let polls = 1; polls <= 5; polls++) await passTime(t, 15_000);
  expect((await row())?.status).toBe("starting");
  await passTime(t, 15_000);
  expect(await row()).toMatchObject(SETUP_FAILED);
});

test("pairing asks the server's helper for a token, with the server's secret", async () => {
  const { t, owner, ann } = await setup();
  const id = await serverAt(t, owner, ann, "ready");
  const limits = vi.spyOn(AbortSignal, "timeout");

  expect(await ann.action(api.codeServerRemote.pair, { id })).toEqual({
    host: "https://203.0.113.7",
    token: "one-time-token",
    label: "ann",
  });
  expect(fakes.events).toEqual([PAIR]);
  const [init] = fakes.inits;
  expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${SECRET}`);
  expect(init?.body).toBe(JSON.stringify({ label: "Factory (@ann)" }));
  expect(init?.redirect).toBe("error");
  expect(limits.mock.calls).toEqual([[15_000]]);

  // Pages opened before pairing moved ask for it under its old name.
  expect(await ann.action(api.codeServersNode.pair, { id })).toMatchObject({ label: "ann" });

  const json = (status: number, body: unknown) => () =>
    new Response(JSON.stringify(body), { status });
  const noAnswer = "The server did not answer. Choose Refresh in its menu.";
  const failures: Array<[string, () => Response | Promise<Response>, string]> = [
    // What fetch does with a redirect too, since none is followed.
    ["a network error", () => Promise.reject(new TypeError("fetch failed")), noAnswer],
    ["502 from Caddy", () => new Response("", { status: 502 }), noAnswer],
    ["a web page", () => new Response("<html></html>", { status: 200 }), noAnswer],
    ["an answer that is too large", json(200, { token: "t".repeat(1_000_001) }), noAnswer],
    ["a helper that fails", json(500, { error: "failed" }), "The server refused to pair."],
    ["no token", json(200, { token: null }), "The server sent no pairing token."],
  ];
  for (const [what, pair, message] of failures) {
    fakes.pair = pair;
    await expect(ann.action(api.codeServerRemote.pair, { id }), what).rejects.toMatchObject({
      data: { code: "server_unreachable", message },
    });
  }
});

test("deleting a server signs it out of GitHub first", async () => {
  const { t, owner, ann } = await setup();
  const id = await serverAt(t, owner, ann, "deleting");
  const name = (await t.run(async (ctx) => ctx.db.get(id)))?.instanceName;
  const limits = vi.spyOn(AbortSignal, "timeout");

  await t.action(internal.codeServersNode.destroy, { id });
  expect(fakes.events).toEqual([
    SIGN_OUT,
    `delete the machine ${name}`,
    `delete the address ${name}-ip`,
  ]);
  // The helper gets the server's secret, an empty body, and 5 s to answer.
  expect(fakes.signOuts).toHaveLength(1);
  expect(new Headers(fakes.signOuts[0]?.headers).get("authorization")).toBe(`Bearer ${SECRET}`);
  expect(fakes.signOuts[0]?.body).toBe("{}");
  expect(limits.mock.calls).toEqual([[5000]]);
  expect(await t.run(async (ctx) => ctx.db.get(id))).toBeNull();
});

test("a server is deleted all the same when the sign-out fails or cannot be asked for", async () => {
  const { t, owner, ann } = await setup();
  const failures: Array<[string, (init: RequestInit) => Response | Promise<Response>]> = [
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
    ["a helper that fails", () => new Response('{"error":"failed"}', { status: 500 })],
    ["a helper from before sign-ins", () => new Response('{"error":"not_found"}', { status: 404 })],
    ["a stopped machine behind Caddy", () => new Response("", { status: 502 })],
    [
      "an answer that throws while it is read",
      () =>
        new Response(
          new ReadableStream({
            pull() {
              throw new Error("connection reset");
            },
          }),
          { status: 200 },
        ),
    ],
  ];
  for (const [what, signOut] of failures) {
    const id = await serverAt(t, owner, ann, "deleting");
    const name = (await t.run(async (ctx) => ctx.db.get(id)))?.instanceName;
    fakes.events = [];
    fakes.signOut = signOut;
    await t.action(internal.codeServersNode.destroy, { id });
    expect(fakes.events, what).toEqual([
      SIGN_OUT,
      `delete the machine ${name}`,
      `delete the address ${name}-ip`,
    ]);
    expect(await t.run(async (ctx) => ctx.db.get(id)), what).toBeNull();
  }

  // A helper that never answers is given up on after 5 s.
  const slow = await serverAt(t, owner, ann, "deleting");
  fakes.events = [];
  // AbortSignal.timeout keeps real time in this test environment: this one follows the fake clock.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("timed out")), ms);
    return stop.signal;
  });
  fakes.signOut = (init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  let done = false;
  const destroyed = t.action(internal.codeServersNode.destroy, { id: slow }).finally(() => {
    done = true;
  });
  for (let i = 0; i < 200 && fakes.events.length === 0; i++) await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(done).toBe(false);
  expect(fakes.events).toEqual([SIGN_OUT]);
  await vi.advanceTimersByTimeAsync(1);
  await destroyed;
  expect(fakes.events).toHaveLength(3);
  expect(await t.run(async (ctx) => ctx.db.get(slow))).toBeNull();
  fakes.signOut = () => new Response("{}", { status: 200 });

  // A secret that cannot be opened: nothing is sent, and the server is still deleted.
  const sealedWrong = await serverAt(t, owner, ann, "deleting");
  await t.mutation(internal.codeServers.patch, { id: sealedWrong, pairSecretCipher: "v1.a.b.c" });
  fakes.events = [];
  await t.action(internal.codeServersNode.destroy, { id: sealedWrong });
  expect(fakes.events.filter((e) => e.startsWith("POST"))).toEqual([]);
  expect(await t.run(async (ctx) => ctx.db.get(sealedWrong))).toBeNull();

  // Without the deployment's secrets key the sign-out cannot be asked for. The delete cannot
  // go on either, since the cloud account's key is sealed with it: the row says so.
  const locked = await serverAt(t, owner, ann, "deleting");
  vi.stubEnv("FACTORY_SECRETS_KEY", "");
  fakes.events = [];
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await t.action(internal.codeServersNode.destroy, { id: locked });
  expect(fakes.events).toEqual([]);
  const failed = await t.run(async (ctx) => ctx.db.get(locked));
  expect(failed?.status).toBe("error");
  expect(failed?.message).toContain("Could not delete the machine");
  expect(logged).toHaveBeenCalledTimes(1);
  vi.stubEnv("FACTORY_SECRETS_KEY", Buffer.alloc(32, 7).toString("base64"));
  await t.mutation(internal.codeServers.patch, { id: locked, status: "deleting" });
  await t.action(internal.codeServersNode.destroy, { id: locked });
  expect(await t.run(async (ctx) => ctx.db.get(locked))).toBeNull();

  // A server that never got an address or a secret has no helper to ask.
  const bare = await ann.mutation(api.codeServers.create, {});
  await t.mutation(internal.codeServers.patch, { id: bare, status: "deleting" });
  fakes.events = [];
  await t.action(internal.codeServersNode.destroy, { id: bare });
  expect(fakes.events.filter((e) => e.startsWith("POST"))).toEqual([]);
  expect(fakes.events).toHaveLength(2);
  expect(await t.run(async (ctx) => ctx.db.get(bare))).toBeNull();
});

test("the bootstrap in the backend matches infra/code-server/bootstrap.sh", async () => {
  const files = import.meta.glob("../../../infra/code-server/bootstrap.sh", {
    query: "?raw",
    import: "default",
  });
  const load = Object.values(files)[0];
  if (!load) throw new Error("infra/code-server/bootstrap.sh is missing");
  expect(CODE_SERVER_BOOTSTRAP).toBe(await load());
});
