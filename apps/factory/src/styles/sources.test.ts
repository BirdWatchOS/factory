// app.css leaves some packages/ui files out of Tailwind's scan (@source not), to keep the one
// render-blocking stylesheet small. This fails when the app imports one of them, because its
// classes would be missing: delete its @source not line in app.css.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const appSrc = resolve(here, "..");
const uiSrc = resolve(here, "../../../../packages/ui/src");
const UI_PREFIX = "@birdwatch/factory-ui/src/";
const IMPORT = /(?:from\s*|import\s*\(\s*|import\s+)["']([^"']+)["']/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function resolveFile(base: string): string | null {
  for (const suffix of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    const path = base + suffix;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

/** Every packages/ui file the app's code reaches through imports. */
function uiFilesInUse(): Set<string> {
  const queue: string[] = [];
  for (const file of sourceFiles(appSrc)) {
    for (const [, spec] of readFileSync(file, "utf8").matchAll(IMPORT)) {
      if (spec?.startsWith(UI_PREFIX)) queue.push(join(uiSrc, spec.slice(UI_PREFIX.length)));
    }
  }
  const seen = new Set<string>();
  while (queue.length > 0) {
    const file = resolveFile(queue.pop()!);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    for (const [, spec] of readFileSync(file, "utf8").matchAll(IMPORT)) {
      if (spec?.startsWith(".")) queue.push(resolve(dirname(file), spec));
    }
  }
  return seen;
}

describe("app.css @source not", () => {
  it("leaves out only packages/ui files the app does not import", () => {
    const css = readFileSync(join(here, "app.css"), "utf8");
    const excluded = Array.from(css.matchAll(/@source not "([^"]+)";/g), ([, path]) =>
      resolve(here, path!),
    );
    expect(excluded.length).toBeGreaterThan(0);
    const inUse = [...uiFilesInUse()];
    const clashes = inUse.filter((file) =>
      excluded.some((path) => file === path || file.startsWith(path + "/")),
    );
    expect(clashes.map((file) => relative(uiSrc, file))).toEqual([]);
  });
});
