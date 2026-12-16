/**
 * The supervisor's settings, from /etc/factory/bootstrap.json (root 0600). The startup script
 * copies it from the machine's one-time bootstrap metadata value. Runner units cannot read it
 * (InaccessiblePaths=/etc/factory).
 */

export const BOOTSTRAP_PATH = "/etc/factory/bootstrap.json";

export interface SupervisorConfig {
  machineId: string;
  /** The machine secret's version. Orders signed for another version are dropped. */
  kv: number;
  /** The machine's own secret (32 bytes), from which its req, rep and seal keys are made. */
  machineSecret: Buffer;
  redisUrl: string;
  redisToken: string;
  /** Whether the supervisor stops the machine when it has nothing to do (D134). */
  idleStop: boolean;
}

/** A bad bootstrap. Its message names fields only, never their values. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const TOKEN = /^[\x21-\x7e]+$/;

export function parseBootstrap(text: string): SupervisorConfig {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ConfigError(`${BOOTSTRAP_PATH} is not valid JSON.`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ConfigError(`${BOOTSTRAP_PATH} must hold a JSON object.`);
  }
  const { machineId, kv, machineSecret, redisUrl, redisToken, idleStop } = value as Record<
    string,
    unknown
  >;
  if (typeof machineId !== "string" || !UUID.test(machineId)) {
    throw new ConfigError("bootstrap.machineId must be a lowercase UUID.");
  }
  if (typeof kv !== "number" || !Number.isSafeInteger(kv) || kv < 1) {
    throw new ConfigError("bootstrap.kv must be a whole number of 1 or more.");
  }
  if (typeof machineSecret !== "string" || !BASE64URL.test(machineSecret)) {
    throw new ConfigError("bootstrap.machineSecret must be base64url text.");
  }
  const secret = Buffer.from(machineSecret, "base64url");
  if (secret.length !== 32) {
    throw new ConfigError("bootstrap.machineSecret must hold 32 bytes.");
  }
  if (typeof redisUrl !== "string" || !isHttpsUrl(redisUrl)) {
    throw new ConfigError("bootstrap.redisUrl must be an https URL.");
  }
  if (typeof redisToken !== "string" || !TOKEN.test(redisToken)) {
    throw new ConfigError("bootstrap.redisToken must be printable text without spaces.");
  }
  if (typeof idleStop !== "boolean") {
    throw new ConfigError("bootstrap.idleStop must be true or false.");
  }
  return { machineId, kv, machineSecret: secret, redisUrl, redisToken, idleStop };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
