import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  deriveMachineSecret,
  machineKeyset,
  openEnvelope,
  openSealed,
  sealSecret,
  signEnvelope,
} from "./envelope.ts";

const ROOT = "test-root-secret-not-real";
const MID = "3b2d6f0e-8c1a-4e5b-9f7d-2a4c6e8f0b1d";
const OTHER = "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f";
const keys = machineKeyset(deriveMachineSecret(ROOT, MID, 1));
const payload = { v: 1, kind: "run", text: "Hello ✓", n: 3 };

describe("deriveMachineSecret and machineKeyset", () => {
  it("are stable, and differ by machineId and kv", () => {
    const secret = deriveMachineSecret(ROOT, MID, 1);
    expect(secret).toHaveLength(32);
    expect(deriveMachineSecret(ROOT, MID, 1).equals(secret)).toBe(true);
    expect(deriveMachineSecret(ROOT, OTHER, 1).equals(secret)).toBe(false);
    expect(deriveMachineSecret(ROOT, MID, 2).equals(secret)).toBe(false);
    expect(deriveMachineSecret("another-root", MID, 1).equals(secret)).toBe(false);
  });

  it("gives three different 32-byte keys", () => {
    expect(keys.req).toHaveLength(32);
    expect(keys.rep).toHaveLength(32);
    expect(keys.seal).toHaveLength(32);
    expect(keys.req.equals(keys.rep)).toBe(false);
    expect(keys.req.equals(keys.seal)).toBe(false);
    expect(keys.rep.equals(keys.seal)).toBe(false);
    expect(machineKeyset(deriveMachineSecret(ROOT, MID, 1)).req.equals(keys.req)).toBe(true);
  });

  it("refuses an empty root secret or a bad kv", () => {
    expect(() => deriveMachineSecret("", MID, 1)).toThrow();
    expect(() => deriveMachineSecret(ROOT, MID, 0)).toThrow();
    expect(() => deriveMachineSecret(ROOT, MID, 1.5)).toThrow();
  });
});

describe("signEnvelope and openEnvelope", () => {
  it("round-trips, from the JSON text or an object a Redis client already parsed", () => {
    const raw = signEnvelope(keys.req, payload);
    const envelope = JSON.parse(raw) as { p: string; s: string };
    expect(envelope.p).toBe(JSON.stringify(payload));
    expect(envelope.s).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(openEnvelope(keys.req, raw)).toEqual(payload);
    expect(openEnvelope(keys.req, envelope)).toEqual(payload);
  });

  it("fails on one changed byte of the payload or the signature", () => {
    const envelope = JSON.parse(signEnvelope(keys.req, payload)) as { p: string; s: string };
    const p = envelope.p.replace('"n":3', '"n":4');
    expect(openEnvelope(keys.req, { ...envelope, p })).toBeNull();
    const first = envelope.s.startsWith("A") ? "B" : "A";
    expect(openEnvelope(keys.req, { ...envelope, s: first + envelope.s.slice(1) })).toBeNull();
  });

  it("fails on another spelling of the right signature", () => {
    const envelope = JSON.parse(signEnvelope(keys.req, payload)) as { p: string; s: string };
    // The last character carries 2 unused bits: flipping the lowest one decodes to the same bytes.
    const last = envelope.s.at(-1) ?? "";
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const twin = alphabet[alphabet.indexOf(last) ^ 1] ?? "";
    const s = envelope.s.slice(0, -1) + twin;
    expect(Buffer.from(s, "base64url").equals(Buffer.from(envelope.s, "base64url"))).toBe(true);
    expect(openEnvelope(keys.req, { ...envelope, s })).toBeNull();
  });

  it("fails with the wrong key", () => {
    const raw = signEnvelope(keys.req, payload);
    expect(openEnvelope(keys.rep, raw)).toBeNull();
    const other = machineKeyset(deriveMachineSecret(ROOT, OTHER, 1));
    expect(openEnvelope(other.req, raw)).toBeNull();
  });

  it.each([
    ["broken JSON", "{"],
    ["null", null],
    ["a number", 7],
    ["a list", "[]"],
    ["no signature", JSON.stringify({ p: "{}" })],
    ["a signature of the wrong length", JSON.stringify({ p: "{}", s: "abc" })],
    ["a padded signature", JSON.stringify({ p: "{}", s: "A".repeat(43) + "=" })],
    ["a payload that is not text", JSON.stringify({ p: {}, s: "A".repeat(43) })],
  ])("fails on %s", (_name, raw) => {
    expect(openEnvelope(keys.req, raw)).toBeNull();
  });

  it("fails on a signed payload that is not JSON", () => {
    const signed = JSON.parse(signEnvelope(keys.req, {})) as { p: string; s: string };
    const s = createHmac("sha256", keys.req).update("not json").digest("base64url");
    expect(openEnvelope(keys.req, { p: "not json", s })).toBeNull();
    expect(openEnvelope(keys.req, signed)).toEqual({});
  });
});

describe("sealSecret and openSealed", () => {
  const aad = "0f0e0d0c-0b0a-4908-8706-050403020100:1:run";

  it("round-trips, with a new IV each time", () => {
    const sealed = sealSecret(keys.seal, "sk-ant-test-key", aad);
    expect(sealed).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain("sk-ant");
    expect(openSealed(keys.seal, sealed, aad)).toBe("sk-ant-test-key");
    expect(sealSecret(keys.seal, "sk-ant-test-key", aad)).not.toBe(sealed);
  });

  it("fails with the wrong associated data or key", () => {
    const sealed = sealSecret(keys.seal, "sk-ant-test-key", aad);
    expect(openSealed(keys.seal, sealed, aad.replace(":1:", ":2:"))).toBeNull();
    expect(openSealed(keys.req, sealed, aad)).toBeNull();
  });

  it("fails on a changed or cut sealed text", () => {
    const sealed = sealSecret(keys.seal, "sk-ant-test-key", aad);
    const bytes = Buffer.from(sealed, "base64url");
    bytes[14] = (bytes[14] ?? 0) ^ 1;
    expect(openSealed(keys.seal, bytes.toString("base64url"), aad)).toBeNull();
    expect(openSealed(keys.seal, sealed.slice(0, 20), aad)).toBeNull();
    expect(openSealed(keys.seal, "not base64url!", aad)).toBeNull();
    expect(openSealed(keys.seal, "", aad)).toBeNull();
  });
});
