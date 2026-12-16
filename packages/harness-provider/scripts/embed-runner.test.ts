import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { filesVersion } from "../src/generic/files-version.ts";
import {
  GENERATED_FILE,
  RUNNER_ENTRY,
  SDK_PACKAGE,
  SUPERVISOR_ENTRY,
  SUPERVISOR_GENERATED_FILE,
  collectRunnerFiles,
  collectSupervisorFiles,
  embedRunner,
  renderRunnerModule,
  renderSupervisorModule,
  runnerVersion,
} from "./embed-runner.ts";

const SRC = join(import.meta.dirname, "..", "src");
const temporaryDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function fakePackage(files: Record<string, string>, sdkVersion = "1.2.3"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "embed-runner-test-"));
  temporaryDirs.push(dir);
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({ dependencies: { [SDK_PACKAGE]: sdkVersion } }),
  );
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(dir, "src", posix.dirname(path)), { recursive: true });
    await writeFile(join(dir, "src", path), content);
  }
  return dir;
}

describe("collectRunnerFiles", () => {
  it("takes the runner's source files, without tests or the generated file", async () => {
    const files = await collectRunnerFiles(SRC);
    const paths = Object.keys(files);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toEqual(
      expect.arrayContaining([
        RUNNER_ENTRY,
        "runner/redis.ts",
        "generic/keys.ts",
        "generic/types.ts",
        "claude-code/provider.ts",
        "claude-code/map.ts",
      ]),
    );
    expect(paths.filter((path) => path.endsWith(".test.ts"))).toEqual([]);
    expect(paths).not.toContain(GENERATED_FILE);
    expect(paths.filter((path) => path.startsWith("index"))).toEqual([]);
  });

  it("holds no supervisor or machine files", async () => {
    const paths = Object.keys(await collectRunnerFiles(SRC));
    expect(paths.filter((path) => /^(supervisor|machine)\//.test(path))).toEqual([]);
  });

  it("gives files that import only each other (with .ts), Node built-ins and the Agent SDK", async () => {
    const files = await collectRunnerFiles(SRC);
    const builtins = new Set(builtinModules);
    for (const [path, source] of Object.entries(files)) {
      const specifiers = [...source.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map(
        (match) => match[1]!,
      );
      for (const specifier of specifiers) {
        if (specifier.startsWith(".")) {
          expect(specifier, path).toMatch(/\.ts$/);
          expect(Object.keys(files), `${path} imports ${specifier}`).toContain(
            posix.normalize(posix.join(posix.dirname(path), specifier)),
          );
        } else if (specifier.startsWith("node:")) {
          expect(builtins.has(specifier.slice(5)), specifier).toBe(true);
        } else {
          expect(specifier, path).toBe(SDK_PACKAGE);
        }
      }
    }
  });
});

describe("collectSupervisorFiles", () => {
  it("takes the supervisor's folders and the files it uses from others, without tests", async () => {
    const files = await collectSupervisorFiles(SRC);
    const paths = Object.keys(files);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toEqual(
      expect.arrayContaining([
        SUPERVISOR_ENTRY,
        "supervisor/loop.ts",
        "machine/keys.ts",
        "machine/protocol.ts",
        "machine/envelope.ts",
        "generic/files-version.ts",
        "generic/login.ts",
        "runner/redis.ts",
        "claude-code/login.ts",
      ]),
    );
    expect(paths.filter((path) => path.endsWith(".test.ts") || path.includes("/testing/"))).toEqual(
      [],
    );
    expect(paths).not.toContain(SUPERVISOR_GENERATED_FILE);
    expect(paths).not.toContain(GENERATED_FILE);
    expect(paths).not.toContain("runner/main.ts");
    expect(paths).not.toContain("claude-code/provider.ts");
  });

  it("gives files that import only each other (with .ts) and Node built-ins", async () => {
    const files = await collectSupervisorFiles(SRC);
    const builtins = new Set(builtinModules);
    for (const [path, source] of Object.entries(files)) {
      const specifiers = [...source.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map(
        (match) => match[1]!,
      );
      for (const specifier of specifiers) {
        if (specifier.startsWith("node:")) {
          expect(builtins.has(specifier.slice(5)), specifier).toBe(true);
          continue;
        }
        expect(specifier, `${path} imports ${specifier}`).toMatch(/^\.\.?\/.*\.ts$/);
        expect(Object.keys(files), `${path} imports ${specifier}`).toContain(
          posix.normalize(posix.join(posix.dirname(path), specifier)),
        );
      }
    }
  });

  it("stays under 200,000 bytes, so the startup script fits in one metadata value", async () => {
    const files = await collectSupervisorFiles(SRC);
    const bytes = Object.values(files).reduce(
      (sum, source) => sum + Buffer.byteLength(source, "utf8"),
      0,
    );
    expect(bytes).toBeLessThan(200_000);
  });
});

describe("renderSupervisorModule", () => {
  it("gives a version that changes when a file changes", () => {
    const files = { [SUPERVISOR_ENTRY]: "one", "machine/keys.ts": "two" };
    const version = (source: string) => /SUPERVISOR_VERSION = "([0-9a-f]{16})"/.exec(source)?.[1];
    const first = version(renderSupervisorModule(files));
    expect(first).toBe(filesVersion(files, "supervisor"));
    expect(version(renderSupervisorModule({ ...files, "machine/keys.ts": "three" }))).not.toBe(
      first,
    );
  });

  it("refuses files without the supervisor's entry", () => {
    expect(() => renderSupervisorModule({ "a.ts": "" })).toThrow(SUPERVISOR_ENTRY);
  });
});

describe("runnerVersion", () => {
  const files = { "a.ts": "one", "b.ts": "two" };

  it("is 16 hex characters and does not depend on key order", () => {
    const version = runnerVersion(files, "1.0.0");
    expect(version).toMatch(/^[0-9a-f]{16}$/);
    expect(runnerVersion({ "b.ts": "two", "a.ts": "one" }, "1.0.0")).toBe(version);
  });

  it("changes when a file, a path or the SDK version changes", () => {
    const version = runnerVersion(files, "1.0.0");
    expect(runnerVersion({ ...files, "b.ts": "three" }, "1.0.0")).not.toBe(version);
    expect(runnerVersion({ "a.ts": "one", "c.ts": "two" }, "1.0.0")).not.toBe(version);
    expect(runnerVersion(files, "1.0.1")).not.toBe(version);
  });
});

describe("renderRunnerModule", () => {
  it("refuses an SDK version that is not pinned", () => {
    expect(() => renderRunnerModule({ [RUNNER_ENTRY]: "" }, "^1.0.0")).toThrow(/exact version/);
  });

  it("refuses files without the runner's entry", () => {
    expect(() => renderRunnerModule({ "a.ts": "" }, "1.0.0")).toThrow(RUNNER_ENTRY);
  });
});

describe("embedRunner", () => {
  it("writes a module that gives back the files, the entry, the SDK version and the version", async () => {
    const files = {
      [RUNNER_ENTRY]: 'import { x } from "./x.ts";\nconsole.log(`${x} "quoted" \\ \u2028`);\n',
      "runner/x.ts": "export const x = 1;\n",
      "runner/x.test.ts": "test",
      "generic/types.ts": "export type T = string;\n",
      "claude-code/provider.ts": "export {};\n",
      "claude-code/login.ts": "export const login = 1;\n",
      "other/ignored.ts": "export {};\n",
      "runner/redis.ts": "export const redis = 1;\n",
      "machine/keys.ts": "export const keys = 1;\n",
      [SUPERVISOR_ENTRY]: 'import "../machine/keys.ts";\n',
      "supervisor/testing/fakes.ts": "export {};\n",
      "supervisor/x.test.ts": "test",
    };
    const dir = await fakePackage(files, "4.5.6");
    const first = await embedRunner(dir);
    expect(first.changed).toBe(true);
    expect(first.path).toBe(join(dir, "src", GENERATED_FILE));

    const generated = await import(/* @vite-ignore */ first.path);
    const expected = {
      "claude-code/login.ts": files["claude-code/login.ts"],
      "claude-code/provider.ts": files["claude-code/provider.ts"],
      "generic/types.ts": files["generic/types.ts"],
      [RUNNER_ENTRY]: files[RUNNER_ENTRY],
      "runner/redis.ts": files["runner/redis.ts"],
      "runner/x.ts": files["runner/x.ts"],
    };
    expect(generated.RUNNER_FILES).toEqual(expected);
    expect(generated.RUNNER_ENTRY).toBe(RUNNER_ENTRY);
    expect(generated.CLAUDE_AGENT_SDK_VERSION).toBe("4.5.6");
    expect(generated.RUNNER_VERSION).toBe(runnerVersion(expected, "4.5.6"));
    expect(
      (await readFile(first.path, "utf8")).startsWith("// Generated by scripts/embed-runner.ts."),
    ).toBe(true);

    expect(first.supervisor.changed).toBe(true);
    expect(first.supervisor.path).toBe(join(dir, "src", SUPERVISOR_GENERATED_FILE));
    const supervisor = await import(/* @vite-ignore */ first.supervisor.path);
    const supervisorFiles = {
      "claude-code/login.ts": files["claude-code/login.ts"],
      "generic/types.ts": files["generic/types.ts"],
      "machine/keys.ts": files["machine/keys.ts"],
      "runner/redis.ts": files["runner/redis.ts"],
      [SUPERVISOR_ENTRY]: files[SUPERVISOR_ENTRY],
    };
    expect(supervisor.SUPERVISOR_FILES).toEqual(supervisorFiles);
    expect(supervisor.SUPERVISOR_ENTRY).toBe(SUPERVISOR_ENTRY);
    expect(supervisor.SUPERVISOR_VERSION).toBe(filesVersion(supervisorFiles, "supervisor"));

    const again = await embedRunner(dir);
    expect(again.changed).toBe(false);
    expect(again.supervisor.changed).toBe(false);
  });
});
