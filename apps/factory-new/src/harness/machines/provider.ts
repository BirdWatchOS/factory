// The machine provider: who supplies a machine and, when it has an API for it, starts and stops it
// (D131). Google Cloud (Compute Engine) is the first; rented servers or own hardware can come later
// behind the same interface. Server only: workflow steps, the machines route and the backstop job
// use it. Design: docs/design/17-harness-machines.md.

/** A machine's power state as the machine provider reports it. */
export type MachinePower = "absent" | "starting" | "running" | "stopping" | "stopped" | "other";

/** Which machine: its name at the machine provider and its zone. */
export interface MachineRef {
  instance: string;
  zone: string;
}

export interface MachineStatus {
  power: MachinePower;
  /** When the machine last started (ms), or null. */
  lastStartAt: number | null;
  /** The boot hash in the machine's boot metadata, or null. */
  bootHash: string | null;
  /** Whether the one-time bootstrap value is still in the machine's boot metadata. */
  hasBootstrap: boolean;
  /** The boot metadata's fingerprint, which a rewrite must send back, or null. */
  fingerprint: string | null;
  /** The machine provider's own word for the state, and its message when it gives one. */
  detail?: string;
}

/**
 * A changing call's answer. A machine provider's error answer is returned, never thrown. A call
 * the machine provider accepted but has not finished names its operation, which operation() reads
 * again: the machine provider may still fail it, as Google Cloud does when a zone is full.
 */
export type OpResult =
  | { ok: true; operation?: string }
  | { ok: false; code: string; message: string };

/** How an accepted call's operation went: still running, finished, or failed with this error. */
export type OperationState =
  | { state: "running" }
  | { state: "done" }
  | { state: "failed"; code: string; message: string };

/** What a machine boots with: the startup script, its hash and the one-time bootstrap value. */
export interface BootMetadata {
  startupScript: string;
  bootHash: string;
  /** JSON for /etc/factory/bootstrap.json, or null to leave it out. It holds the machine's secret. */
  bootstrap: string | null;
}

/**
 * No call waits for the machine provider to finish; the caller reads the status again after a
 * sleep. Every changing call takes a requestId (a UUID), so a retried call is done once.
 */
export interface MachineProvider {
  readonly id: "google-cloud";
  /** Whether the server can start and stop the machine through the machine provider's API. */
  readonly canStartStop: boolean;
  /** Throws MachineProviderError when the machine provider cannot answer. */
  status(ref: MachineRef): Promise<MachineStatus>;
  create(
    ref: MachineRef,
    boot: BootMetadata,
    labels: Record<string, string>,
    requestId: string,
  ): Promise<OpResult>;
  start(ref: MachineRef, requestId: string): Promise<OpResult>;
  stop(ref: MachineRef, requestId: string): Promise<OpResult>;
  setBoot(
    ref: MachineRef,
    boot: BootMetadata,
    fingerprint: string,
    requestId: string,
  ): Promise<OpResult>;
  delete(ref: MachineRef, requestId: string): Promise<OpResult>;
  /**
   * Reads an accepted call's operation again. One the machine provider no longer knows counts as
   * done. Throws MachineProviderError when the machine provider cannot answer.
   */
  operation(ref: MachineRef, operation: string): Promise<OperationState>;
}

/** A machine as server code reads it (machines.forHost in the backend). */
export interface MachineRecord {
  machineId: string;
  instance: string;
  zone: string;
  /** Which derived machine secret is current (machines.secret_version). */
  secretVersion: number;
  /** When the first signed heartbeat was seen and the bootstrap removed, or null. */
  enrolledAt: number | null;
  deletedAt: number | null;
}

/**
 * The machine provider could not answer a status read. Its message is short and never holds a
 * credential, so it can be shown and logged.
 */
export class MachineProviderError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "MachineProviderError";
    this.code = code;
  }
}

/** The longest error text kept from a machine provider. */
export const PROVIDER_MESSAGE_MAX = 200;

/**
 * An error text that is safe to keep, show and log: one line, at most PROVIDER_MESSAGE_MAX
 * characters, with anything shaped like an access token or a private key hidden.
 */
export function safeMessage(text: string): string {
  const clean = text
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?(-----END [A-Z ]+-----|$)/g, "[hidden]")
    .replace(/"private_key"\s*:\s*"[^"]*"?/g, '"private_key":"[hidden]"')
    .replace(/\bya29\.[\w.-]+/g, "[hidden]")
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, "Bearer [hidden]")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > PROVIDER_MESSAGE_MAX
    ? `${clean.slice(0, PROVIDER_MESSAGE_MAX - 1)}…`
    : clean;
}

/** An error's message, made safe. */
export function errorMessage(error: unknown): string {
  return safeMessage(error instanceof Error ? error.message : String(error));
}
