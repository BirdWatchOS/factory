import { describe, expect, it } from "vitest";
import { filesVersion } from "../generic/files-version.ts";
import { runnerFilesKey } from "../machine/keys.ts";
import {
  NPM_BIN,
  RUNNERS_DIR,
  createInstaller,
  ensureRunnerVersion,
  newestRunnerVersion,
  parseRunnerBundle,
  pruneRunnerVersions,
  runnerDir,
} from "./install.ts";
import { FakeFs, FakeHost, FakeRedis } from "./testing/fakes.ts";

const SDK = "0.3.346";
const FILES = {
  "runner/main.ts": 'import "./x.ts";\n',
  "runner/x.ts": "export {};\n",
  "generic/types.ts": "export type T = 1;\n",
};
const V = filesVersion(FILES, SDK);

function setup() {
  const fs = new FakeFs();
  const redis = new FakeRedis();
  const host = new FakeHost(fs);
  const sleeps: number[] = [];
  redis.set(
    runnerFilesKey(V),
    JSON.stringify({ entry: "runner/main.ts", sdkVersion: SDK, files: FILES }),
  );
  const deps = {
    redis,
    fs,
    exec: host.exec,
    pid: 7,
    sleep: async (ms: number) => void sleeps.push(ms),
  };
  return { fs, redis, host, sleeps, deps };
}

describe("ensureRunnerVersion", () => {
  it("writes the files, installs the SDK, then writes VERSION and moves the folder into place", async () => {
    const { fs, host, deps } = setup();
    expect(await ensureRunnerVersion({ ...deps, version: V })).toBe("installed");
    const dir = runnerDir(V);
    expect(await fs.readFile(`${dir}/runner/main.ts`)).toBe(FILES["runner/main.ts"]);
    expect(await fs.readFile(`${dir}/generic/types.ts`)).toBe(FILES["generic/types.ts"]);
    expect(JSON.parse(await fs.readFile(`${dir}/package.json`))).toEqual({
      private: true,
      type: "module",
      dependencies: { "@anthropic-ai/claude-agent-sdk": SDK },
    });
    expect((await fs.readFile(`${dir}/VERSION`)).trim()).toBe(V);
    expect(fs.files.get(`${dir}/VERSION`)?.mode).toBe(0o644);
    expect(await fs.readdir(RUNNERS_DIR)).toEqual([V]);

    const npm = host.calls.find((call) => call.file === NPM_BIN);
    expect(npm?.args).toEqual(["install", "--omit=dev", "--no-audit", "--no-fund"]);
    expect(npm?.options.cwd).toBe(`${dir}.tmp-7`);
    expect(npm?.options.env).toEqual({
      PATH: "/opt/factory/node/bin:/usr/local/bin:/usr/bin:/bin",
      HOME: "/root",
      npm_config_cache: "/var/cache/factory-npm",
    });

    expect(await ensureRunnerVersion({ ...deps, version: V })).toBe("present");
    expect(host.ran(NPM_BIN)).toHaveLength(1);
  });

  it("tries 3 times, then fails and leaves no folder", async () => {
    const { fs, host, sleeps, deps } = setup();
    host.npmFails = true;
    await expect(ensureRunnerVersion({ ...deps, version: V })).rejects.toThrow(
      "npm install exited with 1.",
    );
    expect(host.ran(NPM_BIN)).toHaveLength(3);
    expect(sleeps).toEqual([2_000, 5_000]);
    expect(await fs.readdir(RUNNERS_DIR)).toEqual([]);
  });

  it("refuses files that do not match their version", async () => {
    const { redis, host, deps } = setup();
    redis.set(
      runnerFilesKey(V),
      JSON.stringify({
        entry: "runner/main.ts",
        sdkVersion: SDK,
        files: { ...FILES, "runner/x.ts": "evil" },
      }),
    );
    await expect(ensureRunnerVersion({ ...deps, version: V })).rejects.toThrow(
      "The runner files do not match their version.",
    );
    expect(host.ran(NPM_BIN)).toHaveLength(0);
  });

  it("fails when the files are not in Redis", async () => {
    const { redis, deps } = setup();
    redis.del(runnerFilesKey(V));
    await expect(ensureRunnerVersion({ ...deps, version: V })).rejects.toThrow(
      "The runner files are not in Redis.",
    );
  });
});

describe("parseRunnerBundle", () => {
  it("refuses paths that leave the folder, unpinned SDKs and other entries", () => {
    const bundle = { entry: "runner/main.ts", sdkVersion: SDK, files: FILES };
    expect(parseRunnerBundle(JSON.stringify(bundle))).toEqual(bundle);
    for (const path of [
      "../x.ts",
      "runner/../../x.ts",
      "/etc/x.ts",
      ".hidden/x.ts",
      "runner/x.js",
    ]) {
      expect(parseRunnerBundle({ ...bundle, files: { ...FILES, [path]: "" } }), path).toBeNull();
    }
    expect(parseRunnerBundle({ ...bundle, sdkVersion: "^1.0.0" })).toBeNull();
    expect(parseRunnerBundle({ ...bundle, entry: "runner/x.ts" })).toBeNull();
    expect(parseRunnerBundle("not json")).toBeNull();
  });
});

describe("pruning", () => {
  it("keeps the two newest versions and those in use, and removes leftovers", async () => {
    const fs = new FakeFs();
    const versions = [
      "1111111111111111",
      "2222222222222222",
      "3333333333333333",
      "4444444444444444",
    ];
    for (const version of versions) fs.put(`${runnerDir(version)}/VERSION`, `${version}\n`);
    fs.put(`${RUNNERS_DIR}/5555555555555555.tmp-3/runner/main.ts`, "");
    fs.put(`${RUNNERS_DIR}/6666666666666666/runner/main.ts`, "");
    expect(await newestRunnerVersion(fs)).toBe("4444444444444444");
    const removed = await pruneRunnerVersions(fs, new Set(["1111111111111111"]));
    expect(removed.sort()).toEqual([
      "2222222222222222",
      "5555555555555555.tmp-3",
      "6666666666666666",
    ]);
    expect(await fs.readdir(RUNNERS_DIR)).toEqual([
      "1111111111111111",
      "3333333333333333",
      "4444444444444444",
    ]);
  });
});

describe("createInstaller", () => {
  it("runs installs one at a time", async () => {
    const { host, deps } = setup();
    const installer = createInstaller({ ...deps, keep: () => new Set(), log: () => undefined });
    const results = await Promise.all([installer.ensure(V), installer.ensure(V)]);
    expect(results).toEqual(["installed", "present"]);
    expect(host.ran(NPM_BIN)).toHaveLength(1);
    expect(await installer.newest()).toBe(V);
  });
});
