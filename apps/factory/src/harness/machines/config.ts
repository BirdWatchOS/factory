// The server settings machines need (D131, P138). Names only ever leave this file, never values.
// When a setting is missing, /chat offers only the sandbox and Settings says machines are not set
// up. Design: docs/design/17-harness-machines.md.
import { redisCredentials } from "../redis";

/** The settings machines need, besides the Redis ones (redisCredentials). */
const REQUIRED = [
  "MACHINE_ROOT_SECRET",
  "GCP_SERVICE_ACCOUNT_KEY",
  "GCP_PROJECT_ID",
  "GCP_ZONE",
  "GCP_VM_SERVICE_ACCOUNT",
] as const;

/** The names of the machine settings that are not set. Empty when machines are set up. */
export function missingMachineConfig(): string[] {
  const missing: string[] = REQUIRED.filter((name) => !process.env[name]);
  if (!redisCredentials()) missing.push("UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN");
  return missing;
}

export interface MachineSettings {
  /** The Google Cloud project the machines run in (GCP_PROJECT_ID). */
  projectId: string;
  /** The service account each machine runs as (GCP_VM_SERVICE_ACCOUNT): logs and metrics only. */
  vmServiceAccount: string;
  /** The service account key the server signs Compute Engine calls with (GCP_SERVICE_ACCOUNT_KEY). */
  credentials: Record<string, unknown>;
}

/** The Google Cloud settings. Throws, naming the setting only, when one is missing or bad. */
export function machineSettings(): MachineSettings {
  const missing = missingMachineConfig();
  if (missing.length > 0) {
    throw new Error(
      `Machines are not set up on this server. Missing settings: ${missing.join(", ")}.`,
    );
  }
  let credentials: unknown;
  try {
    credentials = JSON.parse(process.env.GCP_SERVICE_ACCOUNT_KEY ?? "");
  } catch {
    credentials = null;
  }
  if (typeof credentials !== "object" || credentials === null || Array.isArray(credentials)) {
    throw new Error("GCP_SERVICE_ACCOUNT_KEY must be a service account key's JSON.");
  }
  return {
    projectId: process.env.GCP_PROJECT_ID ?? "",
    vmServiceAccount: process.env.GCP_VM_SERVICE_ACCOUNT ?? "",
    credentials: credentials as Record<string, unknown>,
  };
}
