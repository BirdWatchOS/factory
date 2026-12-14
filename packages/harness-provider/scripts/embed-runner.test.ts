import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GENERATED_FILE,
  RUNNER_ENTRY,
  SDK_PACKAGE,
  collectRunnerFiles,
  embedRunner,
  renderRunnerModule,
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
      "other/ignored.ts": "export {};\n",
    };
    const dir = await fakePackage(files, "4.5.6");
    const first = await embedRunner(dir);
    expect(first.changed).toBe(true);
    expect(first.path).toBe(join(dir, "src", GENERATED_FILE));

    const generated = await import(/* @vite-ignore */ first.path);
    const expected = {
      "claude-code/provider.ts": files["claude-code/provider.ts"],
      "generic/types.ts": files["generic/types.ts"],
      [RUNNER_ENTRY]: files[RUNNER_ENTRY],
      "runner/x.ts": files["runner/x.ts"],
    };
    expect(generated.RUNNER_FILES).toEqual(expected);
    expect(generated.RUNNER_ENTRY).toBe(RUNNER_ENTRY);
    expect(generated.CLAUDE_AGENT_SDK_VERSION).toBe("4.5.6");
    expect(generated.RUNNER_VERSION).toBe(runnerVersion(expected, "4.5.6"));
    expect(
      (await readFile(first.path, "utf8")).startsWith("// Generated by scripts/embed-runner.ts."),
    ).toBe(true);

    expect((await embedRunner(dir)).changed).toBe(false);
  });
});
