/**
 * Signing and sealing for the machine protocol. Each machine has its own secret, derived from the
 * server's MACHINE_ROOT_SECRET, and three keys made from it:
 *
 * - req: the web app's server signs orders and sign-in requests with it;
 * - rep: the supervisor signs launch reports, heartbeats, login status and sign-in states;
 * - seal: encrypts the model provider's API key inside a run order.
 *
 * An envelope is `{"p": "<payload JSON>", "s": "<base64url HMAC-SHA256 of p>"}`. Each side drops
 * anything whose signature fails.
 *
 * Only node: built-ins: the supervisor runs this file as is with Node's type stripping.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const SIGNATURE = /^[A-Za-z0-9_-]{43}$/; // 32 bytes, base64url without padding
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** HKDF-SHA256(ikm = rootSecret, salt = machineId, info = "machine-secret:v<kv>", 32 bytes). */
export function deriveMachineSecret(rootSecret: string, machineId: string, kv: number): Buffer {
  if (!rootSecret) throw new Error("The machine root secret is empty.");
  if (!Number.isSafeInteger(kv) || kv < 1)
    throw new Error("kv must be a whole number of 1 or more.");
  return Buffer.from(hkdfSync("sha256", rootSecret, machineId, `machine-secret:v${kv}`, 32));
}

export interface MachineKeyset {
  req: Buffer;
  rep: Buffer;
  seal: Buffer;
}

/** The machine's three keys: HMAC-SHA256(secret, "req" | "rep" | "seal"). */
export function machineKeyset(secret: Uint8Array): MachineKeyset {
  const key = (label: string) => createHmac("sha256", secret).update(label).digest();
  return { req: key("req"), rep: key("rep"), seal: key("seal") };
}

/** `JSON.stringify({ p: JSON.stringify(payload), s: base64url(HMAC-SHA256(key, p)) })`. */
export function signEnvelope(key: Uint8Array, payload: object): string {
  const p = JSON.stringify(payload);
  return JSON.stringify({ p, s: createHmac("sha256", key).update(p).digest("base64url") });
}

/**
 * The payload of a signed envelope, or null on any failure: not an envelope, a bad signature or a
 * payload that is not JSON. raw may be the envelope's JSON text or the object a Redis client
 * already parsed from it. Check the payload's shape with a parser from protocol.ts.
 */
export function openEnvelope(key: Uint8Array, raw: unknown): unknown {
  try {
    const envelope: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) return null;
    const { p, s } = envelope as Record<string, unknown>;
    if (typeof p !== "string" || typeof s !== "string" || !SIGNATURE.test(s)) return null;
    // Compares the canonical base64url text, so only one spelling of a signature passes.
    const expected = Buffer.from(createHmac("sha256", key).update(p).digest("base64url"));
    const given = Buffer.from(s);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    return JSON.parse(p) as unknown;
  } catch {
    return null;
  }
}

/** AES-256-GCM with aad as associated data: base64url(iv (12 bytes) || ciphertext || tag (16 bytes)). */
export function sealSecret(key: Uint8Array, plaintext: string, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url");
}

/** The plaintext of sealSecret's output, or null when the key, the aad or the text is wrong. */
export function openSealed(key: Uint8Array, sealed: string, aad: string): string | null {
  try {
    if (typeof sealed !== "string" || !BASE64URL.test(sealed)) return null;
    const bytes = Buffer.from(sealed, "base64url");
    if (bytes.length < IV_BYTES + TAG_BYTES) return null;
    const iv = bytes.subarray(0, IV_BYTES);
    const tag = bytes.subarray(bytes.length - TAG_BYTES);
    const body = bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES);
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
