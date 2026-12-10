import { describe, expect, it } from "vitest";

import {
  checkKeyFile,
  machineText,
  pairUrl,
  PENDING_STATUS,
  serverActions,
  type ServerStatus,
  sizeText,
  vmServiceAccountProblem,
  withServerStatus,
  zoneProblem,
} from "./code-servers";

describe("machineText and sizeText", () => {
  it("says the vCPUs and memory of each listed size", () => {
    expect(machineText("e2-standard-2")).toBe("2 vCPU, 8 GB");
    expect(machineText("e2-standard-4")).toBe("4 vCPU, 16 GB");
    expect(machineText("e2-standard-8")).toBe("8 vCPU, 32 GB");
  });

  it("falls back to the machine type for other sizes", () => {
    expect(machineText("n2-standard-16")).toBe("n2-standard-16");
  });

  it("adds the disk", () => {
    expect(sizeText("e2-standard-4", 100)).toBe("4 vCPU, 16 GB, 100 GB disk");
  });
});

describe("serverActions", () => {
  const actions = (status: ServerStatus, mine = true) => serverActions({ status, mine });

  it("opens only your own ready server in Code", () => {
    expect(actions("ready").open).toBe(true);
    expect(actions("ready", false).open).toBe(false);
    expect(actions("setting_up").open).toBe(false);
  });

  it("starts a stopped or failed server, and stops a running, setting up or failed one", () => {
    expect(actions("stopped")).toMatchObject({ start: true, stop: false });
    expect(actions("error")).toMatchObject({ start: true, stop: true });
    expect(actions("ready")).toMatchObject({ start: false, stop: true });
    expect(actions("setting_up")).toMatchObject({ start: false, stop: true });
    expect(actions("starting")).toMatchObject({ start: false, stop: false });
  });

  it("offers only Delete while the machine is being created, and nothing while it is deleted", () => {
    const none = { open: false, start: false, stop: false, refresh: false };
    expect(actions("creating")).toEqual({ ...none, remove: true });
    expect(actions("deleting")).toEqual({ ...none, remove: false });
  });

  it("refreshes and deletes in every other status", () => {
    for (const status of [
      "setting_up",
      "ready",
      "stopping",
      "stopped",
      "starting",
      "error",
    ] as const) {
      expect(actions(status)).toMatchObject({ refresh: true, remove: true });
    }
  });
});

describe("withServerStatus", () => {
  const rows = [
    { id: "a", status: "ready" as ServerStatus, message: null, name: "one" },
    { id: "b", status: "stopped" as ServerStatus, message: null, name: "two" },
  ];

  it("moves one server and keeps the other row as it was", () => {
    const next = withServerStatus(rows, "b", PENDING_STATUS.start);
    expect(next[1]).toEqual({
      id: "b",
      status: "starting",
      message: "Starting the machine",
      name: "two",
    });
    expect(next[0]).toBe(rows[0]);
  });
});

describe("pairUrl", () => {
  it("puts the host and label in the query and the token after the hash", () => {
    expect(pairUrl({ host: "https://34.1.2.3", label: "my box", token: "a+b/c=" })).toBe(
      "/code/pair?host=https%3A%2F%2F34.1.2.3&label=my%20box#token=a%2Bb%2Fc%3D",
    );
  });
});

describe("checkKeyFile", () => {
  const key = {
    type: "service_account",
    project_id: "birdwatch-ai",
    client_email: "factory@birdwatch-ai.iam.gserviceaccount.com",
    private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
  };

  it("reads the project and the service account", () => {
    expect(checkKeyFile(JSON.stringify(key))).toEqual({
      ok: true,
      projectId: "birdwatch-ai",
      clientEmail: "factory@birdwatch-ai.iam.gserviceaccount.com",
    });
  });

  it("says what is wrong, in the backend's words", () => {
    expect(checkKeyFile("  ")).toEqual({
      ok: false,
      problem: "Choose the key file, or paste its text.",
    });
    expect(checkKeyFile("{nope")).toMatchObject({ problem: /not JSON/ });
    expect(checkKeyFile("[]")).toMatchObject({ problem: /not a service account key/ });
    expect(checkKeyFile(JSON.stringify({ ...key, type: "user" }))).toMatchObject({
      problem: /not a service account key/,
    });
    expect(checkKeyFile(JSON.stringify({ ...key, project_id: 1 }))).toMatchObject({
      problem: /no project_id/,
    });
    expect(checkKeyFile(JSON.stringify({ ...key, private_key: "x" }))).toMatchObject({
      problem: /no private key/,
    });
  });
});

describe("zoneProblem and vmServiceAccountProblem", () => {
  it("takes a zone like us-central1-a", () => {
    expect(zoneProblem("us-central1-a")).toBeNull();
    expect(zoneProblem(" europe-west4-b ")).toBeNull();
    expect(zoneProblem("us-central1")).toMatch(/us-central1-a/);
  });

  it("takes no VM service account, or a service account email", () => {
    expect(vmServiceAccountProblem("")).toBeNull();
    expect(vmServiceAccountProblem("vm@p.iam.gserviceaccount.com")).toBeNull();
    expect(vmServiceAccountProblem("me@example.com")).toMatch(/iam.gserviceaccount.com/);
  });
});
