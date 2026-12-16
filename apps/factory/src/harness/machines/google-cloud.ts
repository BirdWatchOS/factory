// Google Cloud as a machine provider (P138): Compute Engine's v1 REST API through Google's generated
// client, @googleapis/compute, signed by google-auth-library with the server's service account key.
// Only the client's v1 module (build/v1.js) is loaded, on first use: the package's main entry also
// loads its alpha, beta and preview APIs. No call waits for an operation: the caller reads the
// status again after a sleep. Error answers come back as an OpResult, so a full zone does not use up
// a workflow step's retries. A call Google Cloud accepted returns its operation's name, because
// Google Cloud reports some failures, a full zone (ZONE_RESOURCE_POOL_EXHAUSTED) among them, only
// in the operation after it answered 2xx; the caller reads it again with operation().
// Design: docs/design/17-harness-machines.md (machine provider).
import type { compute_v1 } from "@googleapis/compute/build/v1.js";

import {
  type BootMetadata,
  type MachinePower,
  type MachineProvider,
  MachineProviderError,
  type MachineRef,
  type MachineStatus,
  type OpResult,
  type OperationState,
  errorMessage,
  safeMessage,
} from "./provider";

/** Where Compute Engine's API lives; an error answer from anywhere else is not Compute Engine's. */
export const COMPUTE_ROOT = "https://compute.googleapis.com/";
/** The only scope the server's credential asks for. */
export const COMPUTE_SCOPE = "https://www.googleapis.com/auth/compute";
/** The machine shape (P138): 4 vCPUs and 16 GB, a 100 GB balanced disk, Debian 12. */
export const MACHINE_TYPE = "e2-standard-4";
export const BOOT_DISK_GB = 100;
export const BOOT_DISK_TYPE = "pd-balanced";
export const BOOT_IMAGE = "projects/debian-cloud/global/images/family/debian-12";
/** The VM's own service account may only write logs and metrics. */
export const VM_SCOPES = [
  "https://www.googleapis.com/auth/logging.write",
  "https://www.googleapis.com/auth/monitoring.write",
];
/** Boot metadata keys. Google's guest environment runs startup-script as root at every boot. */
export const BOOT_HASH_KEY = "factory-boot-hash";
export const BOOTSTRAP_KEY = "factory-bootstrap";

/** A Compute Engine call's answer: its HTTP status and body. A GaxiosResponse is one. */
export interface ComputeAnswer {
  status: number;
  data: unknown;
}

type Call<Params> = (params: Params) => Promise<ComputeAnswer>;

/**
 * The calls this machine provider makes on @googleapis/compute's v1 client (compute_v1.Compute).
 * As there, a call throws a GaxiosError when Compute Engine answers with a status that is not 2xx.
 */
export interface ComputeClient {
  instances: {
    get: Call<compute_v1.Params$Resource$Instances$Get>;
    insert: Call<compute_v1.Params$Resource$Instances$Insert>;
    start: Call<compute_v1.Params$Resource$Instances$Start>;
    stop: Call<compute_v1.Params$Resource$Instances$Stop>;
    setMetadata: Call<compute_v1.Params$Resource$Instances$Setmetadata>;
    delete: Call<compute_v1.Params$Resource$Instances$Delete>;
  };
  zoneOperations: {
    get: Call<compute_v1.Params$Resource$Zoneoperations$Get>;
  };
}

export interface GoogleCloudOptions {
  projectId: string;
  /** The service account each machine runs as. */
  vmServiceAccount: string;
  /** The server's service account key. Used when client is not given. */
  credentials?: Record<string, unknown>;
  /** Tests pass a fake client. */
  client?: ComputeClient;
  /** The fetch the default client signs in and calls with. Tests pass a fake. */
  fetch?: typeof fetch;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTANCE = /^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/;
const ZONE = /^[a-z]+-[a-z]+[0-9]+-[a-z]$/;
const PROJECT = /^[a-z][-a-z0-9]{4,28}[a-z0-9]$/;
/** A Compute Engine operation name, such as operation-1734300000000-62947c3e5a0d1-6bd3c3a5. */
const OPERATION = /^[a-z0-9][-a-z0-9_]{0,127}$/i;

/** Compute Engine's instance status as a machine power state. */
const POWER: Record<string, MachinePower> = {
  PROVISIONING: "starting",
  STAGING: "starting",
  RUNNING: "running",
  PENDING_STOP: "stopping",
  STOPPING: "stopping",
  SUSPENDING: "stopping",
  TERMINATED: "stopped",
  SUSPENDED: "other",
  REPAIRING: "other",
};

/**
 * The default client: @googleapis/compute's v1 client and google-auth-library, loaded on first use,
 * signing with the service account key. Only a service account key is accepted: its fields are read
 * here and given to a JWT client, as the library advises instead of its deprecated credentials
 * option. Sign-in and calls use the platform's fetch, so gaxios never loads node-fetch. gaxios
 * retries no Compute Engine call: the workflow step retries, and each changing call has a requestId.
 */
function googleClient(
  credentials: Record<string, unknown>,
  fetchImplementation: typeof fetch,
): () => Promise<ComputeClient> {
  const { type, client_email: email, private_key: key, private_key_id: keyId } = credentials;
  if (type !== "service_account" || typeof email !== "string" || typeof key !== "string") {
    throw new Error("GCP_SERVICE_ACCOUNT_KEY must be a service account key.");
  }
  const load = async (): Promise<ComputeClient> => {
    const [{ compute_v1: v1 }, { JWT }] = await Promise.all([
      import("@googleapis/compute/build/v1.js"),
      import("google-auth-library"),
    ]);
    const auth = new JWT({
      email,
      key,
      ...(typeof keyId === "string" ? { keyId } : {}),
      scopes: [COMPUTE_SCOPE],
      transporterOptions: { fetchImplementation },
    });
    return new v1.Compute({ auth, retry: false });
  };
  let client: Promise<ComputeClient> | undefined;
  return () => {
    // A failed load (a bundling fault) is tried again on the next call.
    client ??= load().catch((error: unknown) => {
      client = undefined;
      throw error;
    });
    return client;
  };
}

export function createGoogleCloudProvider(options: GoogleCloudOptions): MachineProvider {
  const { projectId, vmServiceAccount } = options;
  if (!PROJECT.test(projectId)) throw new Error("GCP_PROJECT_ID is not a Google Cloud project ID.");
  if (!vmServiceAccount) throw new Error("GCP_VM_SERVICE_ACCOUNT is not set.");
  let client: () => Promise<ComputeClient>;
  if (options.client) {
    const given = options.client;
    client = async () => given;
  } else {
    if (!options.credentials) throw new Error("GCP_SERVICE_ACCOUNT_KEY is not set.");
    client = googleClient(options.credentials, options.fetch ?? fetch);
  }

  /** Sends one call. Throws only when no answer came: a network failure or a failed sign-in. */
  async function send(
    call: (compute: ComputeClient) => Promise<ComputeAnswer>,
  ): Promise<ComputeAnswer> {
    try {
      const { status, data } = await call(await client());
      return { status, data };
    } catch (error) {
      const answer = answerIn(error);
      if (answer) return answer;
      throw error;
    }
  }

  /** The instance's path parameters. Checked before any call: a bad ref throws. */
  const at = (ref: MachineRef) => {
    if (!ZONE.test(ref.zone)) throw new Error(`Not a Compute Engine zone: ${ref.zone}`);
    if (!INSTANCE.test(ref.instance)) throw new Error(`Not a Compute Engine name: ${ref.instance}`);
    return { project: projectId, zone: ref.zone, instance: ref.instance };
  };
  const uuid = (requestId: string) => {
    if (!UUID.test(requestId)) throw new Error("A requestId must be a UUID.");
    return requestId;
  };

  /**
   * Sends a changing call. ok on 2xx, with the operation's name while it runs, unless the
   * operation it returns already failed. special
   * names HTTP statuses with their own meaning: "ok" (409 on create, 404 on delete) or
   * "fingerprint" (412 on setMetadata: read the status again). Never throws for an answer.
   */
  async function change(
    call: (compute: ComputeClient) => Promise<ComputeAnswer>,
    special: Partial<Record<number, "ok" | "fingerprint">> = {},
  ): Promise<OpResult> {
    let answer: ComputeAnswer;
    try {
      answer = await send(call);
    } catch (error) {
      return { ok: false, code: "request_failed", message: errorMessage(error) };
    }
    const meaning = special[answer.status];
    if (meaning === "ok") return { ok: true };
    if (meaning === "fingerprint") {
      return { ok: false, code: "fingerprint", message: failure(answer).message };
    }
    if (answer.status >= 200 && answer.status < 300) return operationResult(answer.data);
    return failure(answer);
  }

  return {
    id: "google-cloud",
    canStartStop: true,

    async status(ref) {
      const params = at(ref);
      let answer: ComputeAnswer;
      try {
        answer = await send((compute) => compute.instances.get(params));
      } catch (error) {
        throw new MachineProviderError("request_failed", errorMessage(error));
      }
      if (answer.status === 404) {
        return {
          power: "absent",
          lastStartAt: null,
          bootHash: null,
          hasBootstrap: false,
          fingerprint: null,
        };
      }
      if (answer.status < 200 || answer.status >= 300) {
        const result = failure(answer);
        throw new MachineProviderError(result.code, result.message);
      }
      return statusFrom(answer.data);
    },

    create(ref, boot, labels, requestId) {
      const { project, zone, instance } = at(ref);
      const requestBody: compute_v1.Schema$Instance = {
        name: instance,
        machineType: `zones/${zone}/machineTypes/${MACHINE_TYPE}`,
        labels,
        disks: [
          {
            boot: true,
            autoDelete: true,
            initializeParams: {
              sourceImage: BOOT_IMAGE,
              diskSizeGb: String(BOOT_DISK_GB),
              diskType: `zones/${zone}/diskTypes/${BOOT_DISK_TYPE}`,
            },
          },
        ],
        networkInterfaces: [
          {
            network: "global/networks/default",
            accessConfigs: [{ type: "ONE_TO_ONE_NAT", name: "External NAT" }],
          },
        ],
        serviceAccounts: [{ email: vmServiceAccount, scopes: VM_SCOPES }],
        metadata: { items: bootItems(boot) },
      };
      const params = { project, zone, requestId: uuid(requestId), requestBody };
      return change((compute) => compute.instances.insert(params), { 409: "ok" });
    },

    start(ref, requestId) {
      const params = { ...at(ref), requestId: uuid(requestId) };
      return change((compute) => compute.instances.start(params));
    },

    stop(ref, requestId) {
      const params = { ...at(ref), requestId: uuid(requestId) };
      return change((compute) => compute.instances.stop(params));
    },

    setBoot(ref, boot, fingerprint, requestId) {
      const params = {
        ...at(ref),
        requestId: uuid(requestId),
        requestBody: { ...(fingerprint ? { fingerprint } : {}), items: bootItems(boot) },
      };
      return change((compute) => compute.instances.setMetadata(params), { 412: "fingerprint" });
    },

    delete(ref, requestId) {
      const params = { ...at(ref), requestId: uuid(requestId) };
      return change((compute) => compute.instances.delete(params), { 404: "ok" });
    },

    async operation(ref, name) {
      if (!OPERATION.test(name)) throw new Error("Not a Compute Engine operation name.");
      if (!ZONE.test(ref.zone)) throw new Error(`Not a Compute Engine zone: ${ref.zone}`);
      const params = { project: projectId, zone: ref.zone, operation: name };
      let answer: ComputeAnswer;
      try {
        answer = await send((compute) => compute.zoneOperations.get(params));
      } catch (error) {
        throw new MachineProviderError("request_failed", errorMessage(error));
      }
      // Google Cloud keeps an operation for a while only; one it no longer has is over.
      if (answer.status === 404) return { state: "done" };
      if (answer.status < 200 || answer.status >= 300) {
        const result = failure(answer);
        throw new MachineProviderError(result.code, result.message);
      }
      return operationState(answer.data);
    },
  };
}

/**
 * The answer a thrown GaxiosError carries when Compute Engine answered with a status that is not
 * 2xx, or null when no answer came. A failed sign-in carries an answer from Google's token
 * endpoint instead; it counts as no answer, as a network failure does.
 */
export function answerIn(error: unknown): ComputeAnswer | null {
  const { config, response } = record(error);
  const { status, data } = record(response);
  const url = record(config).url;
  if (typeof status !== "number" || url === undefined) return null;
  return String(url).startsWith(COMPUTE_ROOT) ? { status, data } : null;
}

/** The full boot metadata item list. setMetadata replaces every item, so each call sends all. */
export function bootItems(boot: BootMetadata): { key: string; value: string }[] {
  return [
    { key: "enable-oslogin", value: "TRUE" },
    { key: "block-project-ssh-keys", value: "TRUE" },
    { key: "startup-script", value: boot.startupScript },
    { key: BOOT_HASH_KEY, value: boot.bootHash },
    ...(boot.bootstrap === null ? [] : [{ key: BOOTSTRAP_KEY, value: boot.bootstrap }]),
  ];
}

/** A Compute Engine instance resource as a MachineStatus. */
export function statusFrom(data: unknown): MachineStatus {
  const instance = record(data);
  const raw = typeof instance.status === "string" ? instance.status : "";
  const metadata = record(instance.metadata);
  const items = Array.isArray(metadata.items) ? metadata.items.map(record) : [];
  const item = (key: string) => items.find((entry) => entry.key === key);
  const bootHash = item(BOOT_HASH_KEY)?.value;
  const started =
    typeof instance.lastStartTimestamp === "string" ? Date.parse(instance.lastStartTimestamp) : NaN;
  const message = typeof instance.statusMessage === "string" ? instance.statusMessage : "";
  const detail = safeMessage(message ? `${raw || "UNKNOWN"}: ${message}` : raw || "UNKNOWN");
  return {
    power: POWER[raw] ?? "other",
    lastStartAt: Number.isFinite(started) ? started : null,
    bootHash: typeof bootHash === "string" ? bootHash : null,
    hasBootstrap: item(BOOTSTRAP_KEY) !== undefined,
    fingerprint: typeof metadata.fingerprint === "string" ? metadata.fingerprint : null,
    detail,
  };
}

/**
 * A 2xx answer holds an Operation; one that already failed is a failure too. One that has not
 * finished gives its name, so the caller can read it again.
 */
function operationResult(data: unknown): OpResult {
  const state = operationState(data);
  if (state.state === "failed") return { ok: false, code: state.code, message: state.message };
  const name = record(data).name;
  return state.state === "running" && typeof name === "string" && OPERATION.test(name)
    ? { ok: true, operation: name }
    : { ok: true };
}

/**
 * A Compute Engine Operation's state: failed when it holds an error (Google Cloud puts a full
 * zone's ZONE_RESOURCE_POOL_EXHAUSTED in error.errors[]), done when its status is DONE, and
 * running otherwise (PENDING or RUNNING).
 */
export function operationState(data: unknown): OperationState {
  const operation = record(data);
  const errors = record(operation.error).errors;
  const first = Array.isArray(errors) ? record(errors[0]) : null;
  if (first) {
    const code = typeof first.code === "string" && first.code ? first.code : "operation_failed";
    const message = typeof first.message === "string" ? first.message : code;
    return { state: "failed", code, message: safeMessage(message) };
  }
  return operation.status === "DONE" ? { state: "done" } : { state: "running" };
}

/** A Google Cloud error answer: errors[0].reason (or the HTTP status) and its message. */
function failure(answer: ComputeAnswer): { ok: false; code: string; message: string } {
  const error = record(record(answer.data).error);
  const errors = Array.isArray(error.errors) ? error.errors.map(record) : [];
  const reason = errors[0]?.reason;
  const code = typeof reason === "string" && reason ? reason : String(answer.status);
  const text =
    typeof error.message === "string" && error.message
      ? error.message
      : typeof errors[0]?.message === "string"
        ? errors[0].message
        : `Google Cloud answered ${answer.status}.`;
  return { ok: false, code, message: safeMessage(text) };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
