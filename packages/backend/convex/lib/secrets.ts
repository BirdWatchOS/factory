"use node";
// Encrypts secrets kept in the database: cloud account keys and code server pairing secrets.
// AES-256-GCM with the key in the deployment's FACTORY_SECRETS_KEY (32 bytes, base64). Uses
// node:crypto, so only "use node" files import this.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { fail } from "./errors";

function secretsKey(): Buffer {
  const raw = process.env.FACTORY_SECRETS_KEY;
  if (!raw) fail("not_configured", "FACTORY_SECRETS_KEY is not set on this deployment.");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) fail("not_configured", "FACTORY_SECRETS_KEY must be 32 bytes in base64.");
  return key;
}

/** "v1.<iv>.<ciphertext>.<tag>", each part base64url. */
export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretsKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv, body, tag]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

export function unseal(sealed: string): string {
  const [version, iv, body, tag] = sealed.split(".");
  if (version !== "v1" || !iv || !body || !tag) throw new Error("Not a sealed secret.");
  const decipher = createDecipheriv("aes-256-gcm", secretsKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
