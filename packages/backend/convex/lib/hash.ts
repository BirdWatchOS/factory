// Hashing for claim tokens, API tokens and idempotency request hashes.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { stringify } from "safe-stable-stringify";

/** The SHA-256 of a string's UTF-8 bytes, as 64 lowercase hex characters. */
export function sha256Hex(input: string): string {
  return bytesToHex(sha256(utf8ToBytes(input)));
}

/** Hash of a request: the route, and the body without idempotencyKey, keys sorted. */
export function requestHash(route: string, body: Record<string, unknown>): string {
  const { idempotencyKey: _key, ...rest } = body;
  return sha256Hex(`${route}\n${stringify(rest) ?? ""}`);
}
