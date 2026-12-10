// Pure helpers for the Servers and Cloud accounts sections: machine and disk sizes, status
// badges, which row actions apply, the optimistic status change, the pairing address for Code,
// and a first check of a key file and the other cloud account fields before they are sent.
import type { ChipTone } from "~/components/chip";

import type { CodeServerRow } from "./queries";

export type ServerStatus = CodeServerRow["status"];

/** The sizes people can pick, as in the backend's MACHINE_TYPES (codeServers.ts). */
export const MACHINE_SIZES = [
  { type: "e2-standard-2", vcpu: 2, memoryGb: 8 },
  { type: "e2-standard-4", vcpu: 4, memoryGb: 16 },
  { type: "e2-standard-8", vcpu: 8, memoryGb: 32 },
] as const;
export const DEFAULT_MACHINE_TYPE = "e2-standard-4";

/** The disk sizes people can pick, as in the backend's DISK_SIZES_GB. */
export const DISK_SIZES_GB = [50, 100, 200] as const;
export const DEFAULT_DISK_GB = 100;

export const DEFAULT_ZONE = "us-central1-a";

/** "4 vCPU, 16 GB", or the machine type itself when it is not one of the listed sizes. */
export function machineText(machineType: string): string {
  const size = MACHINE_SIZES.find((each) => each.type === machineType);
  return size ? `${size.vcpu} vCPU, ${size.memoryGb} GB` : machineType;
}

/** "4 vCPU, 16 GB, 100 GB disk". */
export function sizeText(machineType: string, diskGb: number): string {
  return `${machineText(machineType)}, ${diskGb} GB disk`;
}

/** The status badge: its words, its color, and whether work is under way (a spinner). */
export const STATUS_BADGE: Record<ServerStatus, { label: string; tone: ChipTone; busy: boolean }> =
  {
    creating: { label: "Creating", tone: "info", busy: true },
    setting_up: { label: "Setting up", tone: "info", busy: true },
    starting: { label: "Starting", tone: "info", busy: true },
    ready: { label: "Ready", tone: "success", busy: false },
    stopping: { label: "Stopping", tone: "warning", busy: true },
    stopped: { label: "Stopped", tone: "neutral", busy: false },
    deleting: { label: "Deleting", tone: "warning", busy: true },
    error: { label: "Error", tone: "error", busy: false },
  };

export interface ServerActions {
  /** Open in Code: only the server's own owner can pair with it, and only when it is ready. */
  open: boolean;
  start: boolean;
  stop: boolean;
  refresh: boolean;
  remove: boolean;
}

/** The row actions that apply to a server in its status, as the backend allows them. */
export function serverActions(server: { status: ServerStatus; mine: boolean }): ServerActions {
  const status = server.status;
  return {
    open: server.mine && status === "ready",
    start: status === "stopped" || status === "error",
    stop: status === "ready" || status === "setting_up" || status === "error",
    refresh: status !== "creating" && status !== "deleting",
    // While the machine is being created, the backend deletes it once the create finishes.
    remove: status !== "deleting",
  };
}

/** What start, stop and delete change at once, as the backend's mutations write it. */
export const PENDING_STATUS = {
  start: { status: "starting", message: "Starting the machine" },
  stop: { status: "stopping", message: "Stopping the machine" },
  remove: { status: "deleting", message: "Deleting the machine" },
} as const satisfies Record<string, { status: ServerStatus; message: string }>;

/** The rows with one server moved to a new status and message. Other rows keep their identity. */
export function withServerStatus<
  Row extends { id: string; status: ServerStatus; message: string | null },
>(rows: Row[], id: string, change: { status: ServerStatus; message: string }): Row[] {
  return rows.map((row) =>
    row.id === id ? { ...row, status: change.status, message: change.message } : row,
  );
}

/** The address in Code that pairs with a server: T3 Code's own pairing takes the token. */
export function pairUrl({ host, label, token }: { host: string; label: string; token: string }) {
  return `/code/pair?host=${encodeURIComponent(host)}&label=${encodeURIComponent(label)}#token=${encodeURIComponent(token)}`;
}

export type KeyFileCheck =
  | { ok: true; projectId: string; clientEmail: string }
  | { ok: false; problem: string };

/**
 * A first look at a Google Cloud service account key file, with the backend's own words
 * (lib/gcp.ts parseKey). The backend checks it again, and with Google, when it is added.
 */
export function checkKeyFile(text: string): KeyFileCheck {
  if (!text.trim()) return { ok: false, problem: "Choose the key file, or paste its text." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, problem: "The key is not JSON. Paste the whole key file." };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, problem: "This is not a service account key file." };
  }
  const key = parsed as Record<string, unknown>;
  if (key.type !== "service_account") {
    return { ok: false, problem: "This is not a service account key file." };
  }
  if (typeof key.project_id !== "string" || typeof key.client_email !== "string") {
    return { ok: false, problem: "The key file has no project_id or client_email." };
  }
  if (typeof key.private_key !== "string" || !key.private_key.includes("PRIVATE KEY")) {
    return { ok: false, problem: "The key file has no private key." };
  }
  return { ok: true, projectId: key.project_id, clientEmail: key.client_email };
}

const ZONE = /^[a-z]+-[a-z]+[0-9]+-[a-z]$/;
const SERVICE_ACCOUNT = /^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/;

/** The backend's zone rule, for an answer before sending. */
export function zoneProblem(zone: string): string | null {
  return ZONE.test(zone.trim()) ? null : "A zone looks like us-central1-a.";
}

/** The optional VM service account: empty, or an email ending in .iam.gserviceaccount.com. */
export function vmServiceAccountProblem(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed || SERVICE_ACCOUNT.test(trimmed)) return null;
  return "Use an email ending in .iam.gserviceaccount.com, or leave it empty.";
}
