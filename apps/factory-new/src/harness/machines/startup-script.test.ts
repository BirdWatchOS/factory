import { execFileSync } from "node:child_process";

import {
  SUPERVISOR_ENTRY,
  SUPERVISOR_FILES,
  SUPERVISOR_VERSION,
} from "@birdwatch/factory-harness-provider/supervisor-files";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  NODE_SHA256_X64,
  NODE_VERSION,
  STARTUP_SCRIPT_MAX_BYTES,
  bootFor,
  bootHash,
  currentBoot,
  renderStartupScript,
} from "./startup-script";

const MACHINE = { machineId: "0b6a4e8e-7f00-4c1f-9a51-2f7d5c3e8a10", secretVersion: 1 };
const SECRETS = {
  MACHINE_ROOT_SECRET: "root-secret-for-tests-0123456789",
  UPSTASH_REDIS_REST_URL: "https://example-test.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "redis-token-for-tests-ABCDEFGHIJ",
  GCP_SERVICE_ACCOUNT_KEY: '{"private_key":"service-account-key-for-tests"}',
};
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const [name, value] of Object.entries(SECRETS)) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
});
afterEach(() => {
  for (const name of Object.keys(SECRETS)) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

const bundle = { files: SUPERVISOR_FILES, version: SUPERVISOR_VERSION, entry: SUPERVISOR_ENTRY };

/** The files the script writes: path -> decoded text. */
function writtenFiles(script: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const match of script.matchAll(
    /^write_file '([^']+)' <<'FACTORY_FILE'\n([\s\S]*?)\nFACTORY_FILE$/gm,
  )) {
    files[match[1] ?? ""] = Buffer.from((match[2] ?? "").replaceAll("\n", ""), "base64").toString(
      "utf8",
    );
  }
  return files;
}

describe("renderStartupScript", () => {
  it("stays under 200 KB, below Google's 256 KB for one metadata value", () => {
    const script = renderStartupScript(bundle);
    expect(Buffer.byteLength(script, "utf8")).toBeLessThan(STARTUP_SCRIPT_MAX_BYTES);
  });

  it("passes bash -n", () => {
    const script = renderStartupScript(bundle);
    expect(() =>
      execFileSync("bash", ["-n"], { input: script, stdio: ["pipe", "pipe", "pipe"] }),
    ).not.toThrow();
  });

  it("writes every supervisor file as it is", () => {
    const written = writtenFiles(renderStartupScript(bundle));
    expect(Object.keys(written).sort()).toEqual(Object.keys(SUPERVISOR_FILES).sort());
    for (const [path, text] of Object.entries(SUPERVISOR_FILES)) expect(written[path]).toBe(text);
  });

  it("does every startup step, in order", () => {
    const script = renderStartupScript(bundle);
    const steps = [
      "set -euo pipefail",
      "useradd --create-home --home-dir /home/agent",
      "table inet factory_guard",
      "meta skuid agent ip daddr 169.254.169.254 tcp dport != 53 reject",
      "meta skuid agent ip6 daddr fd20:ce::254 udp dport != 53 reject",
      "nft -f /etc/factory/guard.nft",
      "apt_packages\n",
      "sha256sum --check",
      "-H 'Metadata-Flavor: Google'",
      "/etc/factory/bootstrap.json",
      "/opt/factory/supervisor/current",
      "StartLimitIntervalSec=0",
      `ExecStart=/opt/factory/node/bin/node /opt/factory/supervisor/current/${SUPERVISOR_ENTRY}`,
      "Restart=always",
      "RestartSec=3",
      "OOMScoreAdjust=-900",
      "MemoryMax=85%",
      "SystemMaxUse=1G",
      "systemctl daemon-reload",
      "systemctl enable factory-supervisor.service",
      "/usr/local/bin/factory-sign-in",
      "auth login --claudeai",
    ];
    expect(script).toContain(`readonly NODE_SHA256_X64='${NODE_SHA256_X64}'`);
    expect(script).toContain(`readonly SUPERVISOR_VERSION='${SUPERVISOR_VERSION}'`);
    let from = 0;
    for (const step of steps) {
      const at = script.indexOf(step, from);
      expect(at, step).toBeGreaterThanOrEqual(0);
      from = at;
    }
  });

  it("pins Node 24.15 or later and its checksum", () => {
    const [major, minor] = NODE_VERSION.split(".").map(Number);
    expect(major).toBe(24);
    expect(minor).toBeGreaterThanOrEqual(15);
    expect(NODE_SHA256_X64).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a file path it cannot quote", () => {
    expect(() =>
      renderStartupScript({ ...bundle, files: { ...SUPERVISOR_FILES, "a'b.ts": "" } }),
    ).toThrow();
    expect(() => renderStartupScript({ ...bundle, entry: "missing.ts" })).toThrow();
  });
});

describe("bootHash", () => {
  it("is 16 hex characters and changes with the supervisor files", () => {
    const hash = bootHash(renderStartupScript(bundle));
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    const changed = renderStartupScript({
      ...bundle,
      files: {
        ...SUPERVISOR_FILES,
        [SUPERVISOR_ENTRY]: `${SUPERVISOR_FILES[SUPERVISOR_ENTRY]}\n// changed\n`,
      },
    });
    expect(bootHash(changed)).not.toBe(hash);
    expect(currentBoot().bootHash).toBe(hash);
  });
});

describe("bootFor", () => {
  it("never puts a secret in the startup script", () => {
    for (const withBootstrap of [false, true]) {
      const { startupScript } = bootFor(MACHINE, { withBootstrap });
      for (const value of Object.values(SECRETS)) expect(startupScript).not.toContain(value);
      expect(startupScript).not.toContain(MACHINE.machineId);
    }
  });

  it("holds the bootstrap only when asked", () => {
    expect(bootFor(MACHINE, { withBootstrap: false }).bootstrap).toBeNull();
    const boot = bootFor(MACHINE, { withBootstrap: true });
    expect(boot.bootHash).toBe(bootHash(boot.startupScript));
    const bootstrap = JSON.parse(boot.bootstrap ?? "null") as Record<string, unknown>;
    expect(Object.keys(bootstrap).sort()).toEqual(
      ["idleStop", "kv", "machineId", "machineSecret", "redisToken", "redisUrl"].sort(),
    );
    expect(bootstrap).toMatchObject({
      machineId: MACHINE.machineId,
      kv: 1,
      redisUrl: SECRETS.UPSTASH_REDIS_REST_URL,
      redisToken: SECRETS.UPSTASH_REDIS_REST_TOKEN,
      idleStop: true,
    });
    expect(Buffer.from(String(bootstrap.machineSecret), "base64url")).toHaveLength(32);
    expect(boot.bootstrap).not.toContain(SECRETS.MACHINE_ROOT_SECRET);
  });
});
