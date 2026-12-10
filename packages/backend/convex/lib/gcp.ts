"use node";
// Google Compute Engine calls for code servers, through @google-cloud/compute (D70) in REST
// mode. Only "use node" files import this. Long-running operations are waited on with the
// operations clients, as Google's samples do (the package's .promise() is not supported yet).
import * as compute from "@google-cloud/compute";

export interface GcpKey {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** Reads a service account key file's JSON. Throws a plain message on anything else. */
export function parseKey(json: string): GcpKey {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("The key is not JSON. Paste the whole key file.");
  }
  const k = parsed as Record<string, unknown>;
  if (k.type !== "service_account") throw new Error("This is not a service account key file.");
  if (typeof k.project_id !== "string" || typeof k.client_email !== "string") {
    throw new Error("The key file has no project_id or client_email.");
  }
  if (typeof k.private_key !== "string" || !k.private_key.includes("PRIVATE KEY")) {
    throw new Error("The key file has no private key.");
  }
  return { projectId: k.project_id, clientEmail: k.client_email, privateKey: k.private_key };
}

export function regionOf(zone: string): string {
  return zone.split("-").slice(0, 2).join("-");
}

type Op = {
  name?: string | null;
  status?: unknown;
  error?: { errors?: { message?: string | null }[] | null } | null;
};

export function clients(key: GcpKey) {
  const opts = {
    projectId: key.projectId,
    credentials: { client_email: key.clientEmail, private_key: key.privateKey },
    fallback: true as const,
  };
  const zoneOps = new compute.ZoneOperationsClient(opts);
  const regionOps = new compute.RegionOperationsClient(opts);
  const globalOps = new compute.GlobalOperationsClient(opts);
  const project = key.projectId;

  /** Waits for an operation from insert, start, stop or delete, and throws its error. */
  async function wait(started: unknown, where: { zone?: string; region?: string }): Promise<void> {
    const first = started as { latestResponse?: Op } & Op;
    let op: Op = first.latestResponse ?? first;
    for (let i = 0; i < 20 && op.status !== "DONE" && op.name; i++) {
      const name = op.name;
      const [next] = where.zone
        ? await zoneOps.wait({ project, zone: where.zone, operation: name })
        : where.region
          ? await regionOps.wait({ project, region: where.region, operation: name })
          : await globalOps.wait({ project, operation: name });
      op = next as Op;
    }
    const message = op.error?.errors?.map((e) => e.message).join("; ");
    if (message) throw new Error(message);
  }

  return {
    project,
    instances: new compute.InstancesClient(opts),
    addresses: new compute.AddressesClient(opts),
    firewalls: new compute.FirewallsClient(opts),
    wait,
  };
}

/** True for Google's "not found" in gRPC (5) or HTTP (404) form. */
export function isNotFound(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown };
  return (
    e?.code === 5 || e?.code === 404 || /not found|was not found/i.test(String(e?.message ?? ""))
  );
}

/** A short message for people, without Google's request details. */
export function cloudMessage(error: unknown): string {
  const text = String((error as { message?: unknown })?.message ?? error);
  return text.replace(/^\d+ [A-Z_]+: /, "").slice(0, 300);
}
