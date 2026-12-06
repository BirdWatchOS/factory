// Generates the Codex app-server protocol types from the Codex CLI version we pin (D56).
//
//   node scripts/codex-types.ts           regenerate packages/runner/src/adapters/codex/generated
//   node scripts/codex-types.ts --check   fail if the checked-in types differ from a fresh run
//
// The version comes from infra/harness-snapshot/versions.json. packages/runner must pin the same
// @openai/codex version, so the generator is the CLI the harness snapshot installs.
// The output is generated code: never edit it by hand, and do not format or lint it.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..");
const RUNNER = path.join(REPO, "packages/runner");
const OUT = path.join(RUNNER, "src/adapters/codex/generated");
const STAMP = "CODEX_VERSION";

function fail(message: string): never {
  console.error(`codex-types: ${message}`);
  process.exit(1);
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
}

const versions = readJson(path.join(REPO, "infra/harness-snapshot/versions.json"));
const pinned = (versions["codex"] as { version?: string } | undefined)?.version;
if (!pinned) fail("infra/harness-snapshot/versions.json has no codex.version");

const runnerPkg = readJson(path.join(RUNNER, "package.json"));
const devDeps = (runnerPkg["devDependencies"] ?? {}) as Record<string, string>;
if (devDeps["@openai/codex"] !== pinned) {
  fail(
    `packages/runner pins @openai/codex ${devDeps["@openai/codex"]}, versions.json says ${pinned}`,
  );
}
const installed = readJson(path.join(RUNNER, "node_modules/@openai/codex/package.json"))["version"];
if (installed !== pinned) fail(`installed @openai/codex is ${String(installed)}; run pnpm install`);

// An empty CODEX_HOME, so no local Codex config or login can change the output.
const home = mkdtempSync(path.join(tmpdir(), "codex-home-"));
const fresh = mkdtempSync(path.join(tmpdir(), "codex-types-"));
try {
  execFileSync(
    path.join(RUNNER, "node_modules/.bin/codex"),
    ["app-server", "generate-ts", "--out", fresh],
    { env: { ...process.env, CODEX_HOME: home }, stdio: ["ignore", "inherit", "inherit"] },
  );
  writeFileSync(path.join(fresh, STAMP), `${pinned}\n`);

  if (process.argv.includes("--check")) {
    // git diff --no-index exits 0 only when the trees match. Any other exit (a difference, a
    // missing folder, git itself failing) fails the check, so it never passes by accident.
    const diff = (() => {
      try {
        execFileSync("git", ["diff", "--no-index", "--stat", OUT, fresh], { stdio: "pipe" });
        return "";
      } catch (error) {
        const e = error as { status?: number | null; stdout?: Buffer; stderr?: Buffer };
        const output = `${e.stdout?.toString() ?? ""}${e.stderr?.toString() ?? ""}`.trim();
        return output || `git diff failed (status ${String(e.status ?? "none")}): ${String(error)}`;
      }
    })();
    if (diff) {
      // Set the exit code instead of exiting, so the finally block still removes the temp folders.
      console.error(`codex-types: checked-in types differ from codex ${pinned}:\n${diff}`);
      process.exitCode = 1;
    } else {
      console.log(`codex-types: up to date with codex ${pinned}`);
    }
  } else {
    rmSync(OUT, { recursive: true, force: true });
    cpSync(fresh, OUT, { recursive: true });
    const count = readdirSync(OUT, { recursive: true }).filter((f) =>
      String(f).endsWith(".ts"),
    ).length;
    console.log(
      `codex-types: wrote ${count} files from codex ${pinned} to ${path.relative(REPO, OUT)}`,
    );
  }
} finally {
  rmSync(home, { recursive: true, force: true });
  rmSync(fresh, { recursive: true, force: true });
}
