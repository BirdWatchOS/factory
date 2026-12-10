// Code servers and cloud accounts: who may add, change and pair with a server, what a new one
// gets when nothing is chosen, and its limits. Google Cloud and the server's pairing helper are
// faked.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CODE_SERVER_BOOTSTRAP } from "./lib/codeServerBootstrap";
import { addBoard, addPerson, newTest, type Test } from "./test.setup";

// The first test loads Google's client library, which takes seconds when every suite runs at once.
vi.setConfig({ testTimeout: 30_000 });

const fakes = vi.hoisted(() => ({ listCalls: 0, refuseKey: false }));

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
      },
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
});
afterEach(() => {
  vi.useRealTimers();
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
  expect(await code(ann.action(api.codeServersNode.pair, { id }))).toBe("conflict");
  await t.mutation(internal.codeServers.patch, { id, status: "ready", ip: "203.0.113.7" });
  expect(await code(owner.action(api.codeServersNode.pair, { id }))).toBe("forbidden");
  expect(await code(bob.action(api.codeServersNode.pair, { id }))).toBe("forbidden");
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

test("the bootstrap in the backend matches infra/code-server/bootstrap.sh", async () => {
  const files = import.meta.glob("../../../infra/code-server/bootstrap.sh", {
    query: "?raw",
    import: "default",
  });
  const load = Object.values(files)[0];
  if (!load) throw new Error("infra/code-server/bootstrap.sh is missing");
  expect(CODE_SERVER_BOOTSTRAP).toBe(await load());
});
