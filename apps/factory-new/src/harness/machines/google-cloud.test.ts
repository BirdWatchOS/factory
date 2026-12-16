import { generateKeyPairSync } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  BOOTSTRAP_KEY,
  BOOT_HASH_KEY,
  COMPUTE_ROOT,
  COMPUTE_SCOPE,
  type ComputeAnswer,
  type ComputeClient,
  VM_SCOPES,
  answerIn,
  createGoogleCloudProvider,
} from "./google-cloud";
import { type BootMetadata, PROVIDER_MESSAGE_MAX } from "./provider";

const PROJECT = "birdwatch-test";
const ZONE = "us-central1-a";
const REF = { instance: "factory-m-0b6a4e8e-7f00-4c1f-9a51-2f7d5c3e8a10", zone: ZONE };
const AT = { project: PROJECT, zone: ZONE, instance: REF.instance };
const REQUEST_ID = "6f1d2c3b-4a59-4e8f-9b7a-1c2d3e4f5a6b";
const VM_ACCOUNT = "factory-vm@birdwatch-test.iam.gserviceaccount.com";
const INSTANCES_URL = `${COMPUTE_ROOT}compute/v1/projects/${PROJECT}/zones/${ZONE}/instances`;
const BOOT: BootMetadata = {
  startupScript: "#!/bin/bash\necho hi\n",
  bootHash: "0123456789abcdef",
  bootstrap: null,
};

type Method =
  | "instances.get"
  | "instances.insert"
  | "instances.start"
  | "instances.stop"
  | "instances.setMetadata"
  | "instances.delete"
  | "zoneOperations.get";

/**
 * A machine provider on a fake Compute Engine client: each call is recorded and answered in order
 * from answers. An Error is thrown, as the real client throws a GaxiosError for a status that is
 * not 2xx.
 */
function fake(...answers: (ComputeAnswer | Error)[]) {
  const calls: { method: Method; params: unknown }[] = [];
  const answer = (method: Method) => async (params: unknown) => {
    calls.push({ method, params });
    const next = answers.shift() ?? { status: 200, data: { kind: "compute#operation" } };
    if (next instanceof Error) throw next;
    return next;
  };
  const client: ComputeClient = {
    instances: {
      get: answer("instances.get"),
      insert: answer("instances.insert"),
      start: answer("instances.start"),
      stop: answer("instances.stop"),
      setMetadata: answer("instances.setMetadata"),
      delete: answer("instances.delete"),
    },
    zoneOperations: { get: answer("zoneOperations.get") },
  };
  const provider = createGoogleCloudProvider({
    projectId: PROJECT,
    vmServiceAccount: VM_ACCOUNT,
    client,
  });
  return { provider, calls };
}

/** A GaxiosError as the client throws it for a Compute Engine error answer. */
function gaxiosError(status: number, data: unknown, url = `${INSTANCES_URL}/${REF.instance}`) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    name: "GaxiosError",
    status,
    config: { url: new URL(url) },
    response: { status, data },
  });
}

function googleError(status: number, reason: string, message: string) {
  return gaxiosError(status, { error: { code: status, message, errors: [{ reason, message }] } });
}

describe("status", () => {
  it("reads one instance and maps Compute Engine's status to a power state", async () => {
    const cases: [string, string][] = [
      ["PROVISIONING", "starting"],
      ["STAGING", "starting"],
      ["RUNNING", "running"],
      ["PENDING_STOP", "stopping"],
      ["STOPPING", "stopping"],
      ["SUSPENDING", "stopping"],
      ["TERMINATED", "stopped"],
      ["SUSPENDED", "other"],
      ["REPAIRING", "other"],
      ["SOMETHING_NEW", "other"],
    ];
    for (const [status, power] of cases) {
      const { provider, calls } = fake({ status: 200, data: { status } });
      expect((await provider.status(REF)).power).toBe(power);
      expect(calls).toEqual([{ method: "instances.get", params: AT }]);
    }
  });

  it("reads the start time, the boot hash, the bootstrap and the fingerprint", async () => {
    const { provider } = fake({
      status: 200,
      data: {
        status: "RUNNING",
        lastStartTimestamp: "2026-12-15T10:00:00.000-08:00",
        metadata: {
          fingerprint: "abc=",
          items: [
            { key: "startup-script", value: "#!/bin/bash" },
            { key: BOOT_HASH_KEY, value: "fedcba9876543210" },
            { key: BOOTSTRAP_KEY, value: "{}" },
          ],
        },
      },
    });
    expect(await provider.status(REF)).toEqual({
      power: "running",
      lastStartAt: Date.parse("2026-12-15T18:00:00.000Z"),
      bootHash: "fedcba9876543210",
      hasBootstrap: true,
      fingerprint: "abc=",
      detail: "RUNNING",
    });
  });

  it("is absent on a 404", async () => {
    const { provider } = fake(googleError(404, "notFound", "The resource was not found"));
    expect(await provider.status(REF)).toEqual({
      power: "absent",
      lastStartAt: null,
      bootHash: null,
      hasBootstrap: false,
      fingerprint: null,
    });
  });

  it("throws a MachineProviderError with the reason for another error answer", async () => {
    const { provider } = fake(googleError(403, "forbidden", "Required 'compute.instances.get'"));
    await expect(provider.status(REF)).rejects.toMatchObject({
      name: "MachineProviderError",
      code: "forbidden",
      message: "Required 'compute.instances.get'",
    });
    const failing = fake(new Error("socket hang up")).provider;
    await expect(failing.status(REF)).rejects.toMatchObject({
      name: "MachineProviderError",
      code: "request_failed",
      message: "socket hang up",
    });
  });

  it("refuses an instance name or zone that is not Compute Engine's before calling Google Cloud", async () => {
    const { provider, calls } = fake();
    await expect(provider.status({ ...REF, instance: "../other" })).rejects.toThrow();
    await expect(provider.status({ ...REF, zone: "us-central1-a/x" })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("create", () => {
  it("inserts the instance with a requestId", async () => {
    const { provider, calls } = fake();
    const labels = { app: "factory", "factory-machine": "0b6a4e8e-7f00-4c1f-9a51-2f7d5c3e8a10" };
    const boot = { ...BOOT, bootstrap: '{"machineId":"x"}' };
    expect(await provider.create(REF, boot, labels, REQUEST_ID)).toEqual({ ok: true });
    expect(calls).toEqual([
      {
        method: "instances.insert",
        params: {
          project: PROJECT,
          zone: ZONE,
          requestId: REQUEST_ID,
          requestBody: {
            name: REF.instance,
            machineType: "zones/us-central1-a/machineTypes/e2-standard-4",
            labels,
            disks: [
              {
                boot: true,
                autoDelete: true,
                initializeParams: {
                  sourceImage: "projects/debian-cloud/global/images/family/debian-12",
                  diskSizeGb: "100",
                  diskType: "zones/us-central1-a/diskTypes/pd-balanced",
                },
              },
            ],
            networkInterfaces: [
              {
                network: "global/networks/default",
                accessConfigs: [{ type: "ONE_TO_ONE_NAT", name: "External NAT" }],
              },
            ],
            serviceAccounts: [{ email: VM_ACCOUNT, scopes: VM_SCOPES }],
            metadata: {
              items: [
                { key: "enable-oslogin", value: "TRUE" },
                { key: "block-project-ssh-keys", value: "TRUE" },
                { key: "startup-script", value: BOOT.startupScript },
                { key: BOOT_HASH_KEY, value: BOOT.bootHash },
                { key: BOOTSTRAP_KEY, value: '{"machineId":"x"}' },
              ],
            },
          },
        },
      },
    ]);
    expect(VM_SCOPES).toEqual([
      "https://www.googleapis.com/auth/logging.write",
      "https://www.googleapis.com/auth/monitoring.write",
    ]);
  });

  it("leaves the bootstrap out when there is none", async () => {
    const { provider, calls } = fake();
    await provider.create(REF, BOOT, {}, REQUEST_ID);
    const params = calls[0]?.params as
      | { requestBody: { metadata: { items: { key: string }[] } } }
      | undefined;
    const items = params?.requestBody.metadata.items ?? [];
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.key)).not.toContain(BOOTSTRAP_KEY);
  });

  it("counts a 409 as done", async () => {
    const { provider } = fake(googleError(409, "alreadyExists", "The resource already exists"));
    expect(await provider.create(REF, BOOT, {}, REQUEST_ID)).toEqual({ ok: true });
  });

  it("returns ZONE_RESOURCE_POOL_EXHAUSTED instead of throwing", async () => {
    const answer = googleError(
      503,
      "ZONE_RESOURCE_POOL_EXHAUSTED",
      "The zone does not have enough resources.",
    );
    expect(await fake(answer).provider.create(REF, BOOT, {}, REQUEST_ID)).toEqual({
      ok: false,
      code: "ZONE_RESOURCE_POOL_EXHAUSTED",
      message: "The zone does not have enough resources.",
    });
    // The same error inside an operation that already failed.
    const operation: ComputeAnswer = {
      status: 200,
      data: {
        kind: "compute#operation",
        status: "DONE",
        error: { errors: [{ code: "ZONE_RESOURCE_POOL_EXHAUSTED", message: "No capacity." }] },
      },
    };
    expect(await fake(operation).provider.start(REF, REQUEST_ID)).toEqual({
      ok: false,
      code: "ZONE_RESOURCE_POOL_EXHAUSTED",
      message: "No capacity.",
    });
  });

  it("uses the HTTP status when an error answer has no reason", async () => {
    const { provider } = fake(gaxiosError(500, "Internal error"));
    expect(await provider.create(REF, BOOT, {}, REQUEST_ID)).toEqual({
      ok: false,
      code: "500",
      message: "Google Cloud answered 500.",
    });
  });
});

describe("operations", () => {
  it("returns the name of an accepted call's operation while it runs", async () => {
    const running: ComputeAnswer = {
      status: 200,
      data: { kind: "compute#operation", name: "operation-1734300000000-abc", status: "RUNNING" },
    };
    expect(await fake(running).provider.start(REF, REQUEST_ID)).toEqual({
      ok: true,
      operation: "operation-1734300000000-abc",
    });
    const done: ComputeAnswer = {
      status: 200,
      data: { kind: "compute#operation", name: "operation-1734300000000-abc", status: "DONE" },
    };
    expect(await fake(done).provider.start(REF, REQUEST_ID)).toEqual({ ok: true });
  });

  it("finds a full zone in an operation that was still running when the call was accepted", async () => {
    // Google Cloud's REST API puts ZONE_RESOURCE_POOL_EXHAUSTED in the operation's
    // error.errors[], after insert or start answered 200 with a running operation.
    const { provider, calls } = fake(
      {
        status: 200,
        data: { kind: "compute#operation", name: "operation-7", status: "PENDING" },
      },
      {
        status: 200,
        data: { kind: "compute#operation", name: "operation-7", status: "RUNNING" },
      },
      {
        status: 200,
        data: {
          kind: "compute#operation",
          name: "operation-7",
          status: "DONE",
          error: {
            errors: [
              {
                code: "ZONE_RESOURCE_POOL_EXHAUSTED",
                message:
                  "The zone 'projects/p/zones/us-central1-a' does not have enough resources.",
              },
            ],
          },
        },
      },
    );
    const accepted = await provider.create(REF, BOOT, {}, REQUEST_ID);
    expect(accepted).toEqual({ ok: true, operation: "operation-7" });
    expect(await provider.operation(REF, "operation-7")).toEqual({ state: "running" });
    expect(await provider.operation(REF, "operation-7")).toEqual({
      state: "failed",
      code: "ZONE_RESOURCE_POOL_EXHAUSTED",
      message: "The zone 'projects/p/zones/us-central1-a' does not have enough resources.",
    });
    const read = { project: PROJECT, zone: ZONE, operation: "operation-7" };
    expect(calls.slice(1)).toEqual([
      { method: "zoneOperations.get", params: read },
      { method: "zoneOperations.get", params: read },
    ]);
  });

  it("reads a finished operation as done, and one Google Cloud no longer has as done too", async () => {
    const done = fake({ status: 200, data: { name: "operation-8", status: "DONE" } });
    expect(await done.provider.operation(REF, "operation-8")).toEqual({ state: "done" });
    const gone = fake(googleError(404, "notFound", "The resource was not found"));
    expect(await gone.provider.operation(REF, "operation-8")).toEqual({ state: "done" });
  });

  it("throws a MachineProviderError when the operation cannot be read", async () => {
    const { provider } = fake(
      googleError(403, "forbidden", "Required 'compute.zoneOperations.get'"),
    );
    await expect(provider.operation(REF, "operation-9")).rejects.toMatchObject({
      name: "MachineProviderError",
      code: "forbidden",
    });
    const failing = fake(new Error("socket hang up")).provider;
    await expect(failing.operation(REF, "operation-9")).rejects.toMatchObject({
      name: "MachineProviderError",
      code: "request_failed",
    });
  });

  it("refuses an operation name that is not Compute Engine's before calling Google Cloud", async () => {
    const { provider, calls } = fake();
    await expect(provider.operation(REF, "../instances/x")).rejects.toThrow("operation name");
    expect(calls).toHaveLength(0);
  });
});

describe("start, stop and delete", () => {
  it("start and stop with a requestId", async () => {
    const { provider, calls } = fake();
    expect(await provider.start(REF, REQUEST_ID)).toEqual({ ok: true });
    expect(await provider.stop(REF, REQUEST_ID)).toEqual({ ok: true });
    expect(calls).toEqual([
      { method: "instances.start", params: { ...AT, requestId: REQUEST_ID } },
      { method: "instances.stop", params: { ...AT, requestId: REQUEST_ID } },
    ]);
  });

  it("deletes with a requestId and counts a 404 as done", async () => {
    const { provider, calls } = fake(googleError(404, "notFound", "Not found"));
    expect(await provider.delete(REF, REQUEST_ID)).toEqual({ ok: true });
    expect(calls).toEqual([
      { method: "instances.delete", params: { ...AT, requestId: REQUEST_ID } },
    ]);
  });

  it("returns another error answer from a changing call instead of throwing", async () => {
    const { provider } = fake(googleError(403, "forbidden", "Required 'compute.instances.stop'"));
    expect(await provider.stop(REF, REQUEST_ID)).toEqual({
      ok: false,
      code: "forbidden",
      message: "Required 'compute.instances.stop'",
    });
  });

  it("refuses a requestId that is not a UUID before calling Google Cloud", () => {
    const { provider, calls } = fake();
    for (const call of [
      () => provider.start(REF, "step_01"),
      () => provider.stop(REF, "step_01"),
      () => provider.delete(REF, "step_01"),
      () => provider.create(REF, BOOT, {}, "step_01"),
      () => provider.setBoot(REF, BOOT, "fp==", "step_01"),
    ]) {
      expect(call).toThrow("UUID");
    }
    expect(calls).toHaveLength(0);
  });

  it("refuses an instance name or zone that is not Compute Engine's", () => {
    const { provider, calls } = fake();
    expect(() => provider.stop({ ...REF, instance: "../other" }, REQUEST_ID)).toThrow();
    expect(() => provider.stop({ ...REF, zone: "us-central1-a/x" }, REQUEST_ID)).toThrow();
    expect(() => provider.create({ ...REF, instance: "Bad_Name" }, BOOT, {}, REQUEST_ID)).toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("setBoot", () => {
  it("sends the fingerprint and the full item list", async () => {
    const { provider, calls } = fake();
    expect(await provider.setBoot(REF, BOOT, "fp==", REQUEST_ID)).toEqual({ ok: true });
    expect(calls).toEqual([
      {
        method: "instances.setMetadata",
        params: {
          ...AT,
          requestId: REQUEST_ID,
          requestBody: {
            fingerprint: "fp==",
            items: [
              { key: "enable-oslogin", value: "TRUE" },
              { key: "block-project-ssh-keys", value: "TRUE" },
              { key: "startup-script", value: BOOT.startupScript },
              { key: BOOT_HASH_KEY, value: BOOT.bootHash },
            ],
          },
        },
      },
    ]);
  });

  it("says fingerprint on a 412", async () => {
    const { provider } = fake(
      googleError(412, "conditionNotMet", "Supplied fingerprint does not match"),
    );
    expect(await provider.setBoot(REF, BOOT, "old==", REQUEST_ID)).toEqual({
      ok: false,
      code: "fingerprint",
      message: "Supplied fingerprint does not match",
    });
  });
});

describe("errors", () => {
  it("returns a failed request with a short message that hides tokens and keys", async () => {
    const secret = "-----BEGIN PRIVATE KEY-----\nMIIEv...\n-----END PRIVATE KEY-----";
    const error = new Error(`invalid_grant ya29.a0AfH6SMBx ${secret} ${"x".repeat(400)}`);
    const result = await fake(error).provider.stop(REF, REQUEST_ID);
    expect(result).toMatchObject({ ok: false, code: "request_failed" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.message.length).toBeLessThanOrEqual(PROVIDER_MESSAGE_MAX);
    expect(result.message).not.toContain("ya29.a0AfH6SMBx");
    expect(result.message).not.toContain("MIIEv");
  });

  it("hides tokens and keys in a Google Cloud error answer too", async () => {
    const { provider } = fake(
      googleError(
        400,
        "invalid",
        'Bad "private_key": "-----BEGIN PRIVATE KEY-----\nMIIEv" Bearer ya29.abc',
      ),
    );
    const result = await provider.start(REF, REQUEST_ID);
    if (result.ok) throw new Error("expected a failure");
    expect(result.code).toBe("invalid");
    expect(result.message).not.toContain("MIIEv");
    expect(result.message).not.toContain("ya29.abc");
  });

  it("cuts a long Google Cloud message to 200 characters", async () => {
    const { provider } = fake(googleError(400, "invalid", "y".repeat(1_000)));
    const result = await provider.start(REF, REQUEST_ID);
    if (result.ok) throw new Error("expected a failure");
    expect(result.message.length).toBe(PROVIDER_MESSAGE_MAX);
  });

  it("reads an answer only from an error whose request went to Compute Engine", () => {
    expect(answerIn(googleError(404, "notFound", "Not found"))).toMatchObject({ status: 404 });
    // A failed sign-in: Google's token endpoint answered, not Compute Engine.
    const signIn = gaxiosError(
      400,
      { error: "invalid_grant", error_description: "Invalid JWT Signature." },
      "https://oauth2.googleapis.com/token",
    );
    expect(answerIn(signIn)).toBeNull();
    expect(answerIn(new Error("socket hang up"))).toBeNull();
    expect(answerIn("not an error")).toBeNull();
  });
});

/**
 * The default client: @googleapis/compute and google-auth-library for real, with a fake fetch in
 * place of Google's servers, and a service account key made for the test.
 */
describe("the default client", () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const KEY = {
    type: "service_account",
    project_id: PROJECT,
    private_key_id: "test-key-1",
    private_key: privateKey,
    client_email: `factory-admin@${PROJECT}.iam.gserviceaccount.com`,
  };
  const TOKEN_URL = "https://oauth2.googleapis.com/token";

  interface Seen {
    method: string;
    url: string;
    authorization: string | null;
    body: string;
  }

  /**
   * A machine provider whose fetch answers the token endpoint with token (or tokenError) and each
   * Compute Engine call in order from answers. Any other address fails the test.
   */
  function google(answers: [number, unknown][], tokenError?: [number, unknown]) {
    const seen: Seen[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const headers = new Headers(init?.headers);
      seen.push({
        method: init?.method ?? "GET",
        url,
        authorization: headers.get("authorization"),
        body: init?.body === undefined || init.body === null ? "" : String(init.body),
      });
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (url === TOKEN_URL) {
        if (tokenError) return json(...tokenError);
        return json(200, {
          access_token: "ya29.test-token",
          expires_in: 3600,
          token_type: "Bearer",
        });
      }
      if (!url.startsWith(COMPUTE_ROOT)) throw new Error(`Unexpected request to ${url}`);
      const [status, body] = answers.shift() ?? [
        200,
        { kind: "compute#operation", status: "DONE" },
      ];
      return json(status, body);
    }) as typeof fetch;
    const provider = createGoogleCloudProvider({
      projectId: PROJECT,
      vmServiceAccount: VM_ACCOUNT,
      credentials: KEY,
      fetch: fakeFetch,
    });
    return { provider, seen };
  }

  it("accepts only a service account key", () => {
    const options = { projectId: PROJECT, vmServiceAccount: VM_ACCOUNT };
    expect(() =>
      createGoogleCloudProvider({ ...options, credentials: { type: "external_account" } }),
    ).toThrow("service account key");
    expect(() => createGoogleCloudProvider(options)).toThrow("GCP_SERVICE_ACCOUNT_KEY");
    const key = { type: "service_account", client_email: "a@b.c", private_key: "not a key" };
    expect(createGoogleCloudProvider({ ...options, credentials: key }).id).toBe("google-cloud");
  });

  it("signs in with the key and the compute scope, then calls Compute Engine's v1 API", async () => {
    const { provider, seen } = google([
      [200, { kind: "compute#operation", name: "operation-1", status: "RUNNING" }],
    ]);
    expect(await provider.start(REF, REQUEST_ID)).toEqual({ ok: true, operation: "operation-1" });
    expect(seen.map((request) => [request.method, request.url])).toEqual([
      ["POST", TOKEN_URL],
      ["POST", `${INSTANCES_URL}/${REF.instance}/start?requestId=${REQUEST_ID}`],
    ]);
    const assertion = new URLSearchParams(seen[0]?.body).get("assertion") ?? "";
    const [head, claims] = assertion
      .split(".")
      .slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown);
    expect(head).toMatchObject({ alg: "RS256" });
    expect(claims).toMatchObject({ iss: KEY.client_email, scope: COMPUTE_SCOPE });
    expect(seen[1]?.authorization).toBe("Bearer ya29.test-token");
  });

  it("sends the insert body as JSON and maps Compute Engine's error answers", async () => {
    const { provider, seen } = google([
      [409, { error: { code: 409, message: "exists", errors: [{ reason: "alreadyExists" }] } }],
      [
        412,
        {
          error: {
            code: 412,
            message: "Supplied fingerprint does not match",
            errors: [{ reason: "conditionNotMet", message: "Supplied fingerprint does not match" }],
          },
        },
      ],
      [404, { error: { code: 404, message: "not found", errors: [{ reason: "notFound" }] } }],
      [
        503,
        {
          error: {
            code: 503,
            message: "The zone does not have enough resources.",
            errors: [{ reason: "ZONE_RESOURCE_POOL_EXHAUSTED" }],
          },
        },
      ],
      [404, { error: { code: 404, message: "gone", errors: [{ reason: "notFound" }] } }],
    ]);
    expect(await provider.create(REF, BOOT, { app: "factory" }, REQUEST_ID)).toEqual({ ok: true });
    expect(await provider.setBoot(REF, BOOT, "fp==", REQUEST_ID)).toEqual({
      ok: false,
      code: "fingerprint",
      message: "Supplied fingerprint does not match",
    });
    expect((await provider.status(REF)).power).toBe("absent");
    expect(await provider.start(REF, REQUEST_ID)).toEqual({
      ok: false,
      code: "ZONE_RESOURCE_POOL_EXHAUSTED",
      message: "The zone does not have enough resources.",
    });
    expect(await provider.operation(REF, "operation-1")).toEqual({ state: "done" });
    const compute = seen.filter((request) => request.url.startsWith(COMPUTE_ROOT));
    expect(compute.map((request) => [request.method, request.url])).toEqual([
      ["POST", `${INSTANCES_URL}?requestId=${REQUEST_ID}`],
      ["POST", `${INSTANCES_URL}/${REF.instance}/setMetadata?requestId=${REQUEST_ID}`],
      ["GET", `${INSTANCES_URL}/${REF.instance}`],
      ["POST", `${INSTANCES_URL}/${REF.instance}/start?requestId=${REQUEST_ID}`],
      ["GET", `${COMPUTE_ROOT}compute/v1/projects/${PROJECT}/zones/${ZONE}/operations/operation-1`],
    ]);
    expect(JSON.parse(compute[0]?.body ?? "")).toMatchObject({
      name: REF.instance,
      machineType: "zones/us-central1-a/machineTypes/e2-standard-4",
      labels: { app: "factory" },
      serviceAccounts: [{ email: VM_ACCOUNT, scopes: VM_SCOPES }],
    });
    // Signed in once, and no call was retried.
    expect(seen.filter((request) => request.url === TOKEN_URL)).toHaveLength(1);
  });

  it("returns a failed sign-in as a failed request, with no key in its message", async () => {
    const { provider, seen } = google(
      [],
      [400, { error: "invalid_grant", error_description: "Invalid JWT Signature." }],
    );
    const result = await provider.stop(REF, REQUEST_ID);
    expect(result).toEqual({
      ok: false,
      code: "request_failed",
      message: "invalid_grant: Invalid JWT Signature.",
    });
    await expect(provider.status(REF)).rejects.toMatchObject({
      name: "MachineProviderError",
      code: "request_failed",
    });
    expect(seen.every((request) => request.url === TOKEN_URL)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("PRIVATE KEY");
  });
});
