// Copy and sync code from an upstream repo (T3 Code today).
// Design: docs/design/11-upstream-vendoring.md
//
//   node scripts/upstream/sync.ts <command> [file-set] [options]
//
// Commands: status, diff, deps, add, pull, check, drop. Run with `help` for details.
// Runs on Node 24+ with type stripping, so only erasable TypeScript syntax is allowed here.
// Needs `pnpm install` (TypeScript finds the imports; oxfmt formats). Never commits.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { builtinModules } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

const REPO = path.resolve(import.meta.dirname, "../..");
const posix = path.posix;
const CODE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const STYLE_EXTS = [".css"];
const RESOLVE_EXTS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", ".cjs", ".css", ".json"];
/** The runtime extension TypeScript expects in a specifier for each source extension. */
const JS_FOR_TS: Record<string, string> = {
  ".ts": ".js",
  ".tsx": ".js",
  ".mts": ".mjs",
  ".cts": ".cjs",
};
const FORBIDDEN_ROOTS = ["_references", ".git", "node_modules"];

// ---------------------------------------------------------------------------
// Types

type FileSetSpec = {
  from: string;
  to: string;
  include?: string[];
  exclude?: string[];
  why: string;
};

type Manifest = {
  upstream: { name: string; repo: string; checkout: string; license: string; copyright: string };
  /** Upstream path scope → { import prefix → upstream folder }, e.g. "apps/web/": { "~/": "apps/web/src/" }. */
  aliases?: Record<string, Record<string, string>>;
  /** Bare specifier (exact, or prefix ending in "/") → replacement. A value starting with "/" is a repo path. */
  importMap?: Record<string, string>;
  /** Upstream file we do not copy → our own file that stands in for it (a repo path starting with "/"). */
  replacements?: Record<string, string>;
  /** Formatter command that reads stdin and writes stdout; "{file}" becomes the target path. */
  format?: string[];
  brandCheck?: { words: string[]; allow?: string[] };
  fileSets: Record<string, FileSetSpec>;
};

type LockEntry = {
  to: string;
  upstreamBlob: string;
  copiedHash: string;
  deletedUpstream?: string;
};

type LockFileSet = {
  commit: string;
  commitDate: string;
  syncedAt: string;
  files: Record<string, LockEntry>;
};

type Lock = { upstream: string; fileSets: Record<string, LockFileSet> };

type Ctx = {
  name: string;
  vendorDir: string; // repo-relative
  manifest: Manifest;
  lock: Lock;
  checkoutChecked: boolean;
};

type Opts = {
  command: string;
  positional: string[];
  upstream: string;
  fileSet?: string;
  to?: string;
  at?: string;
  fetch?: boolean;
  force: boolean;
  stat: boolean;
};

type Resolution =
  | { kind: "vendored"; spec: string; upstreamPath: string; rewritten: string }
  | { kind: "replaced"; spec: string; upstreamPath: string; rewritten: string }
  | { kind: "mapped"; spec: string; rewritten: string }
  | { kind: "package"; spec: string; pkg: string }
  | { kind: "builtin"; spec: string }
  | { kind: "gap"; spec: string; upstreamPath: string };

type Transformed = { text: string; imports: Resolution[] };

type Tree = { files: Map<string, string>; links: Set<string> };

// ---------------------------------------------------------------------------
// Small helpers

class UsageError extends Error {}

function fail(message: string): never {
  throw new Error(message);
}

function sha256(text: string): string {
  return `sha256:${createHash("sha256").update(text).digest("hex")}`;
}

function short(sha: string): string {
  return sha.slice(0, 7);
}

/** A repo-relative path that stays inside the repo and out of _references, .git and node_modules. */
function cleanRepoPath(p: string, what: string): string {
  const n = posix.normalize(p).replace(/\/+$/, "");
  const parts = n.split("/");
  if (p.startsWith("/") || path.isAbsolute(p) || n === "." || parts.includes("..")) {
    fail(`${what}: "${p}" must be a relative path inside the repo`);
  }
  if (FORBIDDEN_ROOTS.includes(parts[0] as string)) fail(`${what}: "${p}" is in ${parts[0]}/`);
  return n;
}

function abs(repoPath: string): string {
  return path.join(REPO, repoPath);
}

/**
 * Refuse to write or delete through a symlink. Every part of the path that exists must be a real
 * folder (or the file itself), so a linked folder can never send a write or delete elsewhere.
 */
function assertSafeTarget(repoPath: string): string {
  const clean = cleanRepoPath(repoPath, "target");
  let current = REPO;
  for (const part of clean.split("/")) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (stat === undefined) break;
    if (stat.isSymbolicLink()) {
      fail(
        `${repoPath}: ${path.relative(REPO, current)} is a symlink; refusing to write or delete through it`,
      );
    }
  }
  return abs(clean);
}

function readIfExists(repoPath: string): string | undefined {
  const file = abs(repoPath);
  return fs.existsSync(file) && fs.statSync(file).isFile()
    ? fs.readFileSync(file, "utf8")
    : undefined;
}

function writeRepoFile(repoPath: string, text: string): void {
  const file = assertSafeTarget(repoPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function removeRepoFile(repoPath: string): void {
  fs.rmSync(assertSafeTarget(repoPath), { force: true });
}

function isUnder(repoPath: string, dir: string): boolean {
  return repoPath.startsWith(`${dir.replace(/\/+$/, "")}/`);
}

/** Remove empty folders from `repoDir` up to and including `stopAt`. */
function removeEmptyDirs(repoDir: string, stopAt: string): void {
  let dir = repoDir;
  while (dir === stopAt || isUnder(dir, stopAt)) {
    const full = abs(dir);
    if (
      !fs.existsSync(full) ||
      !fs.lstatSync(full).isDirectory() ||
      fs.readdirSync(full).length > 0
    )
      return;
    fs.rmdirSync(assertSafeTarget(dir));
    if (dir === stopAt) return;
    dir = posix.dirname(dir);
  }
}

/** JSON with comments and trailing commas → value. */
function parseJsonc(text: string, label: string): unknown {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  // Drop trailing commas. Strings are intact, so only strip commas followed by } or ].
  let cleaned = "";
  let inString = false;
  for (let k = 0; k < out.length; k++) {
    const c = out[k] as string;
    if (inString) {
      cleaned += c;
      if (c === "\\") {
        cleaned += out[k + 1] ?? "";
        k++;
      } else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    if (c === ",") {
      const rest = out.slice(k + 1).trimStart();
      if (rest.startsWith("}") || rest.startsWith("]")) continue;
    }
    cleaned += c;
  }
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    return fail(`${label}: invalid JSON (${(error as Error).message})`);
  }
}

/** Stable JSON (sorted file sets and files), written to a temp file and renamed into place. */
function writeLock(ctx: Ctx): void {
  const fileSets: Record<string, LockFileSet> = {};
  for (const name of Object.keys(ctx.lock.fileSets).sort()) {
    const set = ctx.lock.fileSets[name] as LockFileSet;
    const files: Record<string, LockEntry> = {};
    for (const up of Object.keys(set.files).sort()) {
      const e = set.files[up] as LockEntry;
      files[up] = {
        to: e.to,
        upstreamBlob: e.upstreamBlob,
        copiedHash: e.copiedHash,
        ...(e.deletedUpstream ? { deletedUpstream: e.deletedUpstream } : {}),
      };
    }
    fileSets[name] = {
      commit: set.commit,
      commitDate: set.commitDate,
      syncedAt: set.syncedAt,
      files,
    };
  }
  const lock: Lock = { upstream: ctx.lock.upstream, fileSets };
  const file = posix.join(ctx.vendorDir, "lock.json");
  writeRepoFile(`${file}.tmp`, `${JSON.stringify(lock, null, 2)}\n`);
  fs.renameSync(abs(`${file}.tmp`), abs(file));
}

// ---------------------------------------------------------------------------
// Context

function loadCtx(name: string): Ctx {
  const vendorDir = posix.join("vendor", name);
  const manifestText = readIfExists(posix.join(vendorDir, "manifest.jsonc"));
  if (manifestText === undefined) fail(`no ${vendorDir}/manifest.jsonc`);
  const manifest = parseJsonc(manifestText, `${vendorDir}/manifest.jsonc`) as Manifest;
  const where = `${vendorDir}/manifest.jsonc`;
  if (!manifest.upstream?.name || !manifest.upstream.checkout || !manifest.fileSets) {
    fail(`${where}: needs upstream.name, upstream.checkout and fileSets`);
  }
  if (manifest.upstream.name !== name) {
    fail(`${where}: upstream.name is "${manifest.upstream.name}", expected "${name}"`);
  }
  for (const [setName, spec] of Object.entries(manifest.fileSets)) {
    if (!spec.from || !spec.to || !spec.why)
      fail(`${where}: file set ${setName} needs from, to and why`);
    spec.to = cleanRepoPath(spec.to, `${where}: file set ${setName} "to"`);
  }
  const repoValues = [
    ...Object.values(manifest.importMap ?? {}),
    ...Object.values(manifest.replacements ?? {}),
  ].filter((v) => v.startsWith("/"));
  for (const v of repoValues) cleanRepoPath(v.slice(1), `${where}: "${v}"`);
  const lockText = readIfExists(posix.join(vendorDir, "lock.json"));
  const lock: Lock = lockText ? (JSON.parse(lockText) as Lock) : { upstream: name, fileSets: {} };
  for (const [setName, set] of Object.entries(lock.fileSets)) {
    for (const e of Object.values(set.files))
      e.to = cleanRepoPath(e.to, `lock.json: file set ${setName}`);
  }
  return { name, vendorDir, manifest, lock, checkoutChecked: false };
}

/** The upstream checkout. Only commands that read upstream history need it; `check` does not. */
function checkoutDir(ctx: Ctx): string {
  const dir = abs(ctx.manifest.upstream.checkout);
  if (!ctx.checkoutChecked) {
    if (!fs.existsSync(path.join(dir, ".git"))) {
      fail(
        `no upstream checkout at ${ctx.manifest.upstream.checkout}. Clone it with full history:\n` +
          `  git clone ${ctx.manifest.upstream.repo} ${ctx.manifest.upstream.checkout}`,
      );
    }
    ctx.checkoutChecked = true;
  }
  return dir;
}

/** The file set named on the command line (positional or --file-set), or every file set. */
function selectedSets(ctx: Ctx, opts: Opts): string[] {
  const name = opts.positional[0] ?? opts.fileSet;
  if (name === undefined) return Object.keys(ctx.manifest.fileSets);
  if (!ctx.manifest.fileSets[name]) fail(`unknown file set "${name}"`);
  return [name];
}

function specOf(ctx: Ctx, name: string): FileSetSpec {
  return ctx.manifest.fileSets[name] ?? fail(`unknown file set "${name}"`);
}

// ---------------------------------------------------------------------------
// Git

function git(ctx: Ctx, args: string[], allowFail = false): string {
  const r = spawnSync("git", ["-C", checkoutDir(ctx), ...args], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
  if (r.status !== 0 && !allowFail) {
    fail(`git ${args.join(" ")} failed:\n${r.stderr.trim()}`);
  }
  return r.status === 0 ? r.stdout : "";
}

function commitExists(ctx: Ctx, rev: string): boolean {
  return (
    spawnSync("git", ["-C", checkoutDir(ctx), "cat-file", "-e", `${rev}^{commit}`]).status === 0
  );
}

function resolveCommit(ctx: Ctx, rev: string): string {
  if (!commitExists(ctx, rev)) {
    fail(
      `commit ${rev} is not in ${ctx.manifest.upstream.checkout}. ` +
        "Run `git fetch` there, or re-clone without --depth.",
    );
  }
  return git(ctx, ["rev-parse", `${rev}^{commit}`]).trim();
}

/** Default target: the upstream default branch as last fetched, else the checkout's HEAD. */
function defaultTarget(ctx: Ctx): string {
  return commitExists(ctx, "refs/remotes/origin/HEAD") ? "refs/remotes/origin/HEAD" : "HEAD";
}

function commitDate(ctx: Ctx, commit: string): string {
  return git(ctx, ["show", "-s", "--format=%cs", commit]).trim();
}

function commitIsAncestor(ctx: Ctx, ancestor: string, descendant: string): boolean {
  const args = ["-C", checkoutDir(ctx), "merge-base", "--is-ancestor", ancestor, descendant];
  return spawnSync("git", args).status === 0;
}

const treeCache = new Map<string, Tree>();

/** Every regular file at a commit (path → blob id), plus the symlinks, which we never copy. */
function tree(ctx: Ctx, commit: string): Tree {
  const cached = treeCache.get(commit);
  if (cached) return cached;
  const out = git(ctx, ["ls-tree", "-r", "-z", "--full-tree", commit]);
  const result: Tree = { files: new Map(), links: new Set() };
  for (const record of out.split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    const [mode, type, blob] = record.slice(0, tab).split(" ");
    const file = record.slice(tab + 1);
    if (type !== "blob" || !blob) continue;
    if (mode === "120000") result.links.add(file);
    else result.files.set(file, blob);
  }
  treeCache.set(commit, result);
  return result;
}

function readBlob(ctx: Ctx, blob: string): string {
  return git(ctx, ["cat-file", "blob", blob]);
}

function mergeFile(
  ours: string,
  base: string,
  theirs: string,
  theirsLabel: string,
): { text: string; conflicts: number } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hatchery-sync-"));
  try {
    const files = ["ours", "base", "theirs"].map((n) => path.join(dir, n));
    fs.writeFileSync(files[0] as string, ours);
    fs.writeFileSync(files[1] as string, base);
    fs.writeFileSync(files[2] as string, theirs);
    const r = spawnSync(
      "git",
      ["merge-file", "-p", "--diff3", "-L", "ours", "-L", "base", "-L", theirsLabel, ...files],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    if (r.status === null || r.status < 0 || r.status > 127) {
      fail(`git merge-file failed: ${r.stderr}`);
    }
    return { text: r.stdout, conflicts: r.status };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// File sets

/**
 * A pattern with no glob characters is an exact path below `from`. A glob without "/" matches the
 * file name at any depth; a glob with "/" matches the path below `from`.
 */
function globMatch(rel: string, patterns: string[]): boolean {
  return patterns.some((p) => {
    if (!/[*?[\]{}]/.test(p)) return rel === p; // an exact name is an exact path below `from`
    return p.includes("/") ? posix.matchesGlob(rel, p) : posix.matchesGlob(posix.basename(rel), p);
  });
}

function fromPrefix(spec: FileSetSpec): string {
  return `${spec.from.replace(/\/+$/, "")}/`;
}

function selects(spec: FileSetSpec, upstreamPath: string): boolean {
  const prefix = fromPrefix(spec);
  if (!upstreamPath.startsWith(prefix)) return false;
  const rel = upstreamPath.slice(prefix.length);
  return globMatch(rel, spec.include ?? ["*"]) && !globMatch(rel, spec.exclude ?? []);
}

/** Upstream files at a commit that belong to a file set. Symlinks are reported, never copied. */
function fileSetFiles(spec: FileSetSpec, t: Tree): { files: string[]; links: string[] } {
  return {
    files: [...t.files.keys()].filter((up) => selects(spec, up)).sort(),
    links: [...t.links].filter((up) => selects(spec, up)).sort(),
  };
}

function targetPath(spec: FileSetSpec, upstreamPath: string): string {
  return posix.join(spec.to, upstreamPath.slice(fromPrefix(spec).length));
}

/** Upstream path → our path, for every file in the lock. */
function lockedMap(ctx: Ctx): Map<string, string> {
  const map = new Map<string, string>();
  for (const set of Object.values(ctx.lock.fileSets)) {
    for (const [up, e] of Object.entries(set.files)) map.set(up, e.to);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Transforms: import rewrite → header → formatter. Same input, same output.

type Specifier = { start: number; end: number; spec: string };

/** Import specifiers with their positions. TypeScript's scanner skips comments and strings. */
function findSpecifiers(text: string, ext: string): Specifier[] {
  if (STYLE_EXTS.includes(ext)) {
    return [...text.matchAll(/@import\s+(?:url\(\s*)?(["'])([^"'\n]+)\1/g)].map((m) => {
      const start = (m.index ?? 0) + m[0].length - 1 - (m[2] as string).length;
      return { start, end: start + (m[2] as string).length, spec: m[2] as string };
    });
  }
  const found: Specifier[] = [];
  for (const ref of ts.preProcessFile(text, true, true).importedFiles) {
    const start = ref.pos + 1; // ref.pos is the opening quote
    const end = start + ref.fileName.length;
    if (text.slice(start, end) === ref.fileName) found.push({ start, end, spec: ref.fileName });
  }
  return found.sort((a, b) => a.start - b.start);
}

function packageName(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] as string);
}

function isBuiltin(spec: string): boolean {
  return spec.startsWith("node:") || builtinModules.includes(packageName(spec));
}

/**
 * Relative import from one of our files to another repo path, in the upstream's style:
 * "./x" stays extensionless, "./x.js" keeps its runtime extension, "./x.css" keeps ".css".
 */
function relativeImport(fromRepoFile: string, toRepoFile: string, originalSpec: string): string {
  let rel = posix.relative(posix.dirname(fromRepoFile), toRepoFile);
  const targetExt = posix.extname(toRepoFile);
  const specExt = posix.extname(originalSpec);
  if (CODE_EXTS.includes(targetExt)) {
    const stem = rel.slice(0, -targetExt.length);
    if (specExt === targetExt) {
      // "./x.ts" → keep as written.
    } else if (specExt !== "" && specExt === JS_FOR_TS[targetExt]) {
      rel = stem + specExt;
    } else {
      rel = stem;
      const namesIndex = /(^|\/)index$/.test(originalSpec);
      if (!namesIndex && rel === "index") rel = ".";
      else if (!namesIndex && rel.endsWith("/index")) rel = rel.slice(0, -"/index".length);
    }
  }
  return rel.startsWith(".") ? rel : `./${rel}`;
}

/** An upstream-internal import (relative or alias) → the upstream path it names, before extensions. */
function internalBase(ctx: Ctx, fromUpstream: string, spec: string): string | undefined {
  if (spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")) {
    return posix.normalize(posix.join(posix.dirname(fromUpstream), spec));
  }
  for (const [scope, prefixes] of Object.entries(ctx.manifest.aliases ?? {})) {
    if (!fromUpstream.startsWith(scope)) continue;
    for (const [prefix, target] of Object.entries(prefixes)) {
      if (spec.startsWith(prefix)) return target + spec.slice(prefix.length);
    }
  }
  return undefined;
}

function findUpstreamFile(files: Map<string, string>, base: string): string | undefined {
  const candidates = [base];
  for (const ext of RESOLVE_EXTS) candidates.push(base + ext);
  const jsExt = posix.extname(base);
  const stem = base.slice(0, -jsExt.length);
  if (jsExt === ".js" || jsExt === ".jsx") candidates.push(`${stem}.ts`, `${stem}.tsx`);
  if (jsExt === ".mjs") candidates.push(`${stem}.mts`);
  if (jsExt === ".cjs") candidates.push(`${stem}.cts`);
  for (const ext of RESOLVE_EXTS) candidates.push(`${base}/index${ext}`);
  return candidates.find((c) => files.has(c));
}

function mapTarget(fromRepoFile: string, value: string, originalSpec: string): string {
  return value.startsWith("/") ? relativeImport(fromRepoFile, value.slice(1), originalSpec) : value;
}

function resolveImport(
  ctx: Ctx,
  upstreamPath: string,
  ourPath: string,
  spec: string,
  files: Map<string, string>,
  vendored: Map<string, string>,
): Resolution {
  // A query (?worker) or hash is kept. A leading "#" is a subpath import, not a hash.
  const q = spec.slice(1).search(/[?#]/);
  const bare = q < 0 ? spec : spec.slice(0, q + 1);
  const query = q < 0 ? "" : spec.slice(q + 1);
  const base = internalBase(ctx, upstreamPath, bare);
  if (base !== undefined) {
    const found = findUpstreamFile(files, base) ?? base;
    const vendoredTo = vendored.get(found);
    if (vendoredTo) {
      const rewritten = relativeImport(ourPath, vendoredTo, bare) + query;
      return { kind: "vendored", spec, upstreamPath: found, rewritten };
    }
    const replacement = ctx.manifest.replacements?.[found];
    if (replacement) {
      const rewritten = mapTarget(ourPath, replacement, bare) + query;
      return { kind: "replaced", spec, upstreamPath: found, rewritten };
    }
    return { kind: "gap", spec, upstreamPath: found };
  }
  const map = ctx.manifest.importMap ?? {};
  const exact = map[bare];
  if (exact !== undefined)
    return { kind: "mapped", spec, rewritten: mapTarget(ourPath, exact, bare) + query };
  const prefix = Object.keys(map)
    .filter((k) => k.endsWith("/") && bare.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  if (prefix !== undefined) {
    const value = (map[prefix] as string) + bare.slice(prefix.length);
    return { kind: "mapped", spec, rewritten: mapTarget(ourPath, value, bare) + query };
  }
  if (isBuiltin(bare)) return { kind: "builtin", spec };
  return { kind: "package", spec, pkg: packageName(bare) };
}

function commentLines(ext: string, lines: string[]): string[] {
  if (STYLE_EXTS.includes(ext)) return lines.map((l) => `/* ${l} */`);
  return lines.map((l) => `// ${l}`);
}

function headerLines(ctx: Ctx, upstreamPath: string): string[] {
  const { name, license, copyright } = ctx.manifest.upstream;
  return commentLines(posix.extname(upstreamPath), [
    `Vendored from ${name}: ${upstreamPath}`,
    `${license} License, ${copyright.replace(/\.$/, "")}. See ${ctx.vendorDir}/LICENSE.`,
    `Edit freely. The upstream commit is in ${ctx.vendorDir}/lock.json; \`node scripts/upstream/sync.ts status\` shows upstream changes.`,
  ]);
}

/** Index of the exact header for this upstream file (after an optional shebang), or -1. */
function headerAt(ctx: Ctx, upstreamPath: string, text: string): number {
  const expected = headerLines(ctx, upstreamPath);
  const lines = text.split("\n", expected.length + 1);
  const start = (lines[0] ?? "").startsWith("#!") ? 1 : 0;
  return expected.every((line, i) => lines[start + i] === line) ? start : -1;
}

/** Whether a file starts with any vendored-from header (to find copies missing from the lock). */
function hasHeaderMarker(ctx: Ctx, text: string): boolean {
  const lines = text.split("\n", 2);
  const marker = `Vendored from ${ctx.name}: `;
  return lines.some((l) => l.startsWith(`// ${marker}`) || l.startsWith(`/* ${marker}`));
}

function runFormatter(command: string[], ourPath: string, text: string): string {
  const [bin, ...args] = command.map((part) => part.replaceAll("{file}", ourPath)) as [
    string,
    ...string[],
  ];
  const r = spawnSync(bin, args, {
    cwd: REPO,
    input: text,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) fail(`formatter ${bin} could not run (${r.error.message}). Run pnpm install.`);
  if (r.status !== 0) fail(`formatter failed on ${ourPath}:\n${(r.stderr || r.stdout).trim()}`);
  if (r.stdout.trim() === "" && text.trim() !== "") {
    fail(`formatter printed nothing for ${ourPath}. Is the path ignored by the formatter config?`);
  }
  return r.stdout;
}

// oxfmt returns the input unchanged, with exit code 0 and no warning, when the formatter config
// ignores the path. So each path is first tried once with text the formatter must change.
const PROBE_CODE = "const  probe=1\n";
const PROBE_STYLE = "a{color:red}\n";
const probedPaths = new Set<string>();

function format(ctx: Ctx, ourPath: string, text: string): string {
  const command = ctx.manifest.format;
  if (!command || command.length === 0) return text;
  if (!probedPaths.has(ourPath)) {
    const probe = STYLE_EXTS.includes(posix.extname(ourPath)) ? PROBE_STYLE : PROBE_CODE;
    if (runFormatter(command, ourPath, probe) === probe) {
      fail(`formatter left ${ourPath} unformatted. Is the path ignored by the formatter config?`);
    }
    probedPaths.add(ourPath);
  }
  return runFormatter(command, ourPath, text);
}

const transformCache = new Map<string, Transformed>();

function transform(
  ctx: Ctx,
  upstreamPath: string,
  ourPath: string,
  blob: string,
  files: Map<string, string>,
  vendored: Map<string, string>,
): Transformed {
  const ext = posix.extname(upstreamPath);
  if (!CODE_EXTS.includes(ext) && !STYLE_EXTS.includes(ext)) {
    fail(`${upstreamPath}: only ${[...CODE_EXTS, ...STYLE_EXTS].join(" ")} files can be vendored`);
  }
  const source = readBlob(ctx, blob);
  const imports: Resolution[] = [];
  // 1. Import rewrite, last specifier first so earlier positions stay valid.
  let rewritten = source;
  const specs = findSpecifiers(source, ext);
  const resolved = specs.map((s) =>
    resolveImport(ctx, upstreamPath, ourPath, s.spec, files, vendored),
  );
  for (let i = specs.length - 1; i >= 0; i--) {
    const s = specs[i] as Specifier;
    const r = resolved[i] as Resolution;
    if ("rewritten" in r)
      rewritten = rewritten.slice(0, s.start) + r.rewritten + rewritten.slice(s.end);
  }
  imports.push(...resolved);
  // 2. Header, after a shebang if there is one.
  const lines = rewritten.split("\n");
  const at = (lines[0] ?? "").startsWith("#!") ? 1 : 0;
  lines.splice(at, 0, ...headerLines(ctx, upstreamPath));
  const withHeader = lines.join("\n");
  // 3. Formatter. Cached: formatting is the slow step and the same text formats the same way.
  const key = `${ourPath}\0${sha256(withHeader)}`;
  const cached = transformCache.get(key);
  if (cached) return { text: cached.text, imports };
  const result = { text: format(ctx, ourPath, withHeader), imports };
  transformCache.set(key, result);
  return result;
}

// ---------------------------------------------------------------------------
// Brand check and conflict markers

type BrandHit = { file: string; line: number; word: string; text: string };

/** Brand words outside the exact vendored header. Allowed fragments are cut out before matching. */
function brandHits(
  ctx: Ctx,
  file: string,
  upstreamPath: string | undefined,
  text: string,
): BrandHit[] {
  const words = ctx.manifest.brandCheck?.words ?? [];
  const allow = ctx.manifest.brandCheck?.allow ?? [];
  const start = upstreamPath === undefined ? -1 : headerAt(ctx, upstreamPath, text);
  const hits: BrandHit[] = [];
  text.split("\n").forEach((line, i) => {
    if (start >= 0 && i >= start && i < start + 3) return;
    let rest = line;
    for (const a of allow) rest = rest.replaceAll(a, " ");
    const lower = rest.toLowerCase();
    for (const word of words) {
      if (lower.includes(word.toLowerCase()))
        hits.push({ file, line: i + 1, word, text: line.trim() });
    }
  });
  return hits;
}

function printBrandHits(hits: BrandHit[]): void {
  for (const h of hits) console.log(`  ${h.file}:${h.line}  "${h.word}"  ${h.text.slice(0, 120)}`);
}

const CONFLICT_RE = /^(<{7}|\|{7}|={7}|>{7})( |$)/m;

function hasConflictMarkers(text: string): boolean {
  return CONFLICT_RE.test(text);
}

// ---------------------------------------------------------------------------
// File state: pristine (we never edited it) or modified, computed each run.

type FileState = "pristine" | "modified" | "missing";

function fileState(
  ctx: Ctx,
  set: LockFileSet,
  upstreamPath: string,
  entry: LockEntry,
  vendored: Map<string, string>,
): FileState {
  const ours = readIfExists(entry.to);
  if (ours === undefined) return "missing";
  if (sha256(ours) === entry.copiedHash) return "pristine";
  // The hash can be stale after a formatter upgrade or an import-rule change. Re-run the transforms.
  const base = transform(
    ctx,
    upstreamPath,
    entry.to,
    entry.upstreamBlob,
    tree(ctx, set.commit).files,
    vendored,
  );
  return base.text === ours ? "pristine" : "modified";
}

// ---------------------------------------------------------------------------
// Dependencies of a file set

type Gap = { file: string; spec: string; upstreamPath: string };

type DepReport = {
  gaps: Gap[];
  replaced: Map<string, string>;
  mapped: Map<string, string>;
  missingStandIns: Set<string>;
  packages: Map<
    string,
    { files: Set<string>; ours: string | undefined; upstream: string | undefined }
  >;
};

/** Nearest package.json at or above a repo folder. */
function nearestPackageJson(repoDir: string): string | undefined {
  let dir = repoDir;
  while (true) {
    const candidate = dir === "." ? "package.json" : posix.join(dir, "package.json");
    if (fs.existsSync(abs(candidate))) return candidate;
    if (dir === "." || dir === "") return undefined;
    dir = posix.dirname(dir);
  }
}

function declaredDeps(pkg: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["peerDependencies", "devDependencies", "dependencies"]) {
    Object.assign(out, (pkg[key] as Record<string, string> | undefined) ?? {});
  }
  return out;
}

/** Minimal reader for pnpm-workspace.yaml `catalog:` and `catalogs:` blocks. */
function readCatalogs(yaml: string): Map<string, Record<string, string>> {
  const catalogs = new Map<string, Record<string, string>>();
  let current: Record<string, string> | undefined;
  let mode: "none" | "catalog" | "catalogs" = "none";
  for (const raw of yaml.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "");
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const text = line.trim();
    if (indent === 0) {
      mode = text === "catalog:" ? "catalog" : text === "catalogs:" ? "catalogs" : "none";
      if (mode === "catalog") {
        current = {};
        catalogs.set("default", current);
      }
      continue;
    }
    if (mode === "catalogs" && indent === 2 && text.endsWith(":")) {
      current = {};
      catalogs.set(text.slice(0, -1).replace(/^["']|["']$/g, ""), current);
      continue;
    }
    if (mode !== "none" && current) {
      const m = text.match(/^(["']?)(.+?)\1\s*:\s*(.+)$/);
      if (m) current[m[2] as string] = (m[3] as string).replace(/^["']|["']$/g, "");
    }
  }
  return catalogs;
}

function upstreamVersion(
  ctx: Ctx,
  commit: string,
  fromFile: string,
  pkg: string,
): string | undefined {
  const files = tree(ctx, commit).files;
  let dir = posix.dirname(fromFile);
  let spec: string | undefined;
  while (spec === undefined) {
    const candidate = dir === "." ? "package.json" : posix.join(dir, "package.json");
    const blob = files.get(candidate);
    if (blob) spec = declaredDeps(JSON.parse(readBlob(ctx, blob)) as Record<string, unknown>)[pkg];
    if (spec !== undefined || dir === ".") break;
    dir = posix.dirname(dir);
  }
  if (spec === undefined) return undefined;
  if (!spec.startsWith("catalog:")) return spec;
  const yamlBlob = files.get("pnpm-workspace.yaml");
  if (!yamlBlob) return spec;
  const catalogName = spec.slice("catalog:".length) || "default";
  const value = readCatalogs(readBlob(ctx, yamlBlob)).get(catalogName)?.[pkg];
  return value ? `${value} (${spec})` : spec;
}

function depReport(
  ctx: Ctx,
  spec: FileSetSpec,
  commit: string,
  transformed: Map<string, Transformed>,
): DepReport {
  const report: DepReport = {
    gaps: [],
    replaced: new Map(),
    mapped: new Map(),
    missingStandIns: new Set(),
    packages: new Map(),
  };
  const pkgJson = nearestPackageJson(spec.to);
  const ours = pkgJson
    ? declaredDeps(JSON.parse(readIfExists(pkgJson) as string) as Record<string, unknown>)
    : {};
  for (const [up, t] of transformed) {
    for (const r of t.imports) {
      if (r.kind === "gap")
        report.gaps.push({ file: up, spec: r.spec, upstreamPath: r.upstreamPath });
      if (r.kind === "replaced") {
        report.replaced.set(
          r.upstreamPath,
          ctx.manifest.replacements?.[r.upstreamPath] ?? r.rewritten,
        );
      }
      if (r.kind === "mapped")
        report.mapped.set(r.spec, ctx.manifest.importMap?.[r.spec] ?? r.rewritten);
      if (r.kind === "replaced" || r.kind === "mapped") {
        const value =
          r.kind === "replaced"
            ? ctx.manifest.replacements?.[r.upstreamPath]
            : ctx.manifest.importMap?.[r.spec];
        if (value?.startsWith("/") && !fs.existsSync(abs(value.slice(1)))) {
          report.missingStandIns.add(value);
        }
      }
      const pkg =
        r.kind === "package"
          ? r.pkg
          : (r.kind === "mapped" || r.kind === "replaced") && !r.rewritten.startsWith(".")
            ? packageName(r.rewritten)
            : undefined;
      if (pkg !== undefined) {
        const entry = report.packages.get(pkg) ?? {
          files: new Set<string>(),
          ours: ours[pkg],
          upstream:
            r.kind === "package"
              ? upstreamVersion(ctx, commit, up, pkg)
              : `none; stands in for ${r.kind === "replaced" ? r.upstreamPath : packageName(r.spec)}`,
        };
        entry.files.add(up);
        report.packages.set(pkg, entry);
      }
    }
  }
  return report;
}

function printDepReport(report: DepReport, spec: FileSetSpec): number {
  const pkgJson = nearestPackageJson(spec.to) ?? "(no package.json above target)";
  let problems = 0;
  console.log(`  npm packages (checked against ${pkgJson}):`);
  for (const [pkg, e] of [...report.packages].sort(([a], [b]) => a.localeCompare(b))) {
    const status = e.ours ? `ok ${e.ours}` : "MISSING";
    if (!e.ours) problems++;
    console.log(
      `    ${status.padEnd(16)} ${pkg}  (upstream ${e.upstream ?? "?"}; ${e.files.size} files)`,
    );
  }
  if (report.replaced.size > 0) {
    console.log("  replaced upstream files (our stand-ins):");
    for (const [up, to] of report.replaced) console.log(`    ${up} → ${to}`);
  }
  if (report.mapped.size > 0) {
    console.log("  import map:");
    for (const [from, to] of report.mapped) console.log(`    ${from} → ${to}`);
  }
  if (report.missingStandIns.size > 0) {
    console.log("  MISSING stand-ins (the manifest points at files that do not exist):");
    for (const file of report.missingStandIns) console.log(`    ${file}`);
    problems += report.missingStandIns.size;
  }
  if (report.gaps.length > 0) {
    console.log("  GAPS (upstream files imported but not vendored or replaced):");
    for (const g of report.gaps) console.log(`    ${g.file}: "${g.spec}" → ${g.upstreamPath}`);
    problems += report.gaps.length;
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Planning and applying a sync. Every transform and merge runs before anything is
// written, so a formatter error leaves the tree and the lock untouched.

type Action =
  | { kind: "write"; up: string; entry: LockEntry; text: string; verb: string }
  | { kind: "delete"; up: string; to: string; removeFile: boolean }
  | { kind: "mark"; up: string; deletedAt: string }
  | { kind: "entry"; up: string; entry: LockEntry };

type SetPlan = {
  name: string;
  target: string;
  /** Named on the command line. Other file sets are re-planned at their pinned commit only so
   * that files importing a newly vendored (or removed) file are rewritten. */
  primary: boolean;
  /** The pinned commit before this run; undefined for a first add. */
  from: string | undefined;
  actions: Action[];
  conflicts: number;
  collisions: string[];
  gaps: Gap[];
  brand: BrandHit[];
  transformed: Map<string, Transformed>;
  notes: string[];
};

/** Pre-pass: which files each set will add, and which it will drop, so imports resolve across sets. */
function finalVendoredMap(ctx: Ctx, targets: Map<string, string>): Map<string, string> {
  const before = lockedMap(ctx);
  const map = new Map(before);
  for (const [name, target] of targets) {
    const spec = specOf(ctx, name);
    const set = ctx.lock.fileSets[name];
    const t = tree(ctx, target);
    for (const up of fileSetFiles(spec, t).files) {
      const to = targetPath(spec, up);
      if (!set?.files[up] && !fs.existsSync(abs(to))) map.set(up, to);
    }
    for (const [up, e] of Object.entries(set?.files ?? {})) {
      if (!t.files.has(up) && fileState(ctx, set as LockFileSet, up, e, before) !== "modified")
        map.delete(up);
    }
  }
  return map;
}

/**
 * Plans for the file sets named on the command line (moved to `primary`'s target, new files
 * copied), plus every other file set in the lock at its pinned commit. The vendored map changes
 * when a file comes or goes, and files that import it, in any file set, must follow.
 */
function planAll(ctx: Ctx, primary: Map<string, string>): SetPlan[] {
  const vendored = finalVendoredMap(ctx, primary);
  const others = Object.keys(ctx.lock.fileSets).filter(
    (n) => !primary.has(n) && ctx.manifest.fileSets[n],
  );
  return [
    ...[...primary].map(([n, target]) => planSet(ctx, n, target, vendored, true)),
    ...others.map((n) =>
      planSet(ctx, n, (ctx.lock.fileSets[n] as LockFileSet).commit, vendored, false),
    ),
  ];
}

function planSet(
  ctx: Ctx,
  name: string,
  target: string,
  vendored: Map<string, string>,
  primary: boolean,
): SetPlan {
  const spec = specOf(ctx, name);
  const set = ctx.lock.fileSets[name];
  const t = tree(ctx, target);
  const before = lockedMap(ctx);
  const plan: SetPlan = {
    name,
    target,
    primary,
    from: set?.commit,
    actions: [],
    conflicts: 0,
    collisions: [],
    gaps: [],
    brand: [],
    transformed: new Map(),
    notes: [],
  };
  const { files: selected, links } = primary ? fileSetFiles(spec, t) : { files: [], links: [] };
  for (const link of links) plan.notes.push(`skipped symlink ${link} (never copied)`);
  const takeTransform = (up: string, to: string, blob: string): Transformed => {
    const result = transform(ctx, up, to, blob, t.files, vendored);
    plan.transformed.set(up, result);
    for (const r of result.imports) {
      if (r.kind === "gap")
        plan.gaps.push({ file: up, spec: r.spec, upstreamPath: r.upstreamPath });
    }
    return result;
  };

  for (const [up, e] of Object.entries(set?.files ?? {})) {
    if (!isUnder(e.to, spec.to))
      fail(`lock.json: ${e.to} is outside file set ${name} (${spec.to})`);
    const theirsBlob = t.files.get(up);
    const ours = readIfExists(e.to);
    if (theirsBlob === undefined) {
      if (e.deletedUpstream && ours === undefined) {
        plan.actions.push({ kind: "delete", up, to: e.to, removeFile: false });
        continue;
      }
      if (e.deletedUpstream) {
        plan.notes.push(
          `kept ${e.to} (deleted upstream at ${short(e.deletedUpstream)}; we modified it)`,
        );
        continue;
      }
      const state = fileState(ctx, set as LockFileSet, up, e, before);
      if (state === "modified") plan.actions.push({ kind: "mark", up, deletedAt: target });
      else plan.actions.push({ kind: "delete", up, to: e.to, removeFile: state === "pristine" });
      continue;
    }
    // theirs: the transforms applied to the target blob, with the files vendored after this sync.
    // base: what we wrote before, at the pinned commit, with the files vendored before. A change
    // in either (an upstream edit, a newly vendored neighbour) reaches pristine and modified files.
    const theirs = takeTransform(up, e.to, theirsBlob);
    const entry: LockEntry = {
      to: e.to,
      upstreamBlob: theirsBlob,
      copiedHash: sha256(theirs.text),
    };
    const entryChanged =
      theirsBlob !== e.upstreamBlob ||
      entry.copiedHash !== e.copiedHash ||
      e.deletedUpstream !== undefined;
    const verb = theirsBlob === e.upstreamBlob ? "refreshed" : "updated";
    const write = (text: string, label: string) => {
      plan.actions.push({ kind: "write", up, entry, text, verb: label });
      plan.brand.push(...brandHits(ctx, e.to, up, text));
    };
    if (ours === undefined) {
      write(theirs.text, "restored");
      continue;
    }
    const base = transform(
      ctx,
      up,
      e.to,
      e.upstreamBlob,
      tree(ctx, (set as LockFileSet).commit).files,
      before,
    );
    if (sha256(ours) === e.copiedHash || ours === base.text) {
      if (theirs.text !== ours) write(theirs.text, verb);
      else if (entryChanged) plan.actions.push({ kind: "entry", up, entry });
    } else if (theirs.text === base.text) {
      if (entryChanged) plan.actions.push({ kind: "entry", up, entry });
    } else {
      const merged = mergeFile(ours, base.text, theirs.text, `${ctx.name}@${short(target)}`);
      plan.conflicts += merged.conflicts;
      write(merged.text, merged.conflicts > 0 ? `CONFLICT (${merged.conflicts})` : "merged");
    }
  }

  for (const up of selected) {
    if (set?.files[up]) continue;
    const to = targetPath(spec, up);
    const owner = Object.entries(ctx.lock.fileSets).find(([n, s]) => n !== name && s.files[up]);
    if (owner) fail(`${up} is already vendored by file set ${owner[0]}`);
    if (fs.existsSync(abs(to))) {
      plan.collisions.push(to);
      continue;
    }
    const blob = t.files.get(up) as string;
    const result = takeTransform(up, to, blob);
    plan.actions.push({
      kind: "write",
      up,
      entry: { to, upstreamBlob: blob, copiedHash: sha256(result.text) },
      text: result.text,
      verb: "new",
    });
    plan.brand.push(...brandHits(ctx, to, up, result.text));
  }
  // Report gaps only in files this run writes, so a gap accepted earlier with --force does not
  // fail every later sync, and a gap that a sync creates is never silent.
  const written = new Set(plan.actions.filter((a) => a.kind === "write").map((a) => a.up));
  plan.gaps = plan.gaps.filter((g) => written.has(g.file));
  return plan;
}

function printPlan(plan: SetPlan, showGaps = true): void {
  const from = plan.from;
  if (!plan.primary && plan.actions.length === 0) return;
  const head = !plan.primary
    ? `at ${short(plan.target)} (imports follow the files that came or went)`
    : from && from !== plan.target
      ? `${short(from)} → ${short(plan.target)}`
      : `at ${short(plan.target)}`;
  console.log(`${plan.name}: ${head}`);
  for (const a of plan.actions) {
    if (a.kind === "write") console.log(`  ${a.verb.padEnd(14)} ${a.entry.to}`);
    if (a.kind === "delete") console.log(`  ${"deleted".padEnd(14)} ${a.to}`);
    if (a.kind === "mark")
      console.log(`  ${"KEPT".padEnd(14)} ${a.up} (deleted upstream; we modified it)`);
  }
  for (const c of plan.collisions) {
    console.log(
      `  ${"BLOCKED".padEnd(14)} ${c} (new upstream file, but a file is already there; not overwritten)`,
    );
  }
  for (const n of plan.notes) console.log(`  ${n}`);
  if (!showGaps) return;
  for (const g of plan.gaps)
    console.log(`  ${"GAP".padEnd(14)} ${g.file}: "${g.spec}" → ${g.upstreamPath}`);
}

/** Write the planned files, then the lock. The lock is written even if a write fails midway. */
function applyPlans(ctx: Ctx, plans: SetPlan[]): void {
  try {
    for (const plan of plans) {
      const set: LockFileSet = ctx.lock.fileSets[plan.name] ?? {
        commit: plan.target,
        commitDate: commitDate(ctx, plan.target),
        syncedAt: new Date().toISOString(),
        files: {},
      };
      ctx.lock.fileSets[plan.name] = set;
      const spec = specOf(ctx, plan.name);
      for (const a of plan.actions) {
        if (a.kind === "write") {
          writeRepoFile(a.entry.to, a.text);
          set.files[a.up] = a.entry;
        } else if (a.kind === "delete") {
          if (a.removeFile) removeRepoFile(a.to);
          removeEmptyDirs(posix.dirname(a.to), spec.to);
          delete set.files[a.up];
        } else if (a.kind === "mark") {
          (set.files[a.up] as LockEntry).deletedUpstream = a.deletedAt;
        } else {
          set.files[a.up] = a.entry;
        }
      }
      if (set.commit !== plan.target || plan.actions.length > 0) {
        set.commit = plan.target;
        set.commitDate = commitDate(ctx, plan.target);
        set.syncedAt = new Date().toISOString();
      }
    }
  } finally {
    writeLock(ctx);
  }
}

// ---------------------------------------------------------------------------
// Commands

function cmdStatus(ctx: Ctx, opts: Opts): number {
  if (opts.fetch) git(ctx, ["fetch", "--quiet", "origin"]);
  const target = resolveCommit(ctx, opts.to ?? defaultTarget(ctx));
  const targetTree = tree(ctx, target);
  const vendored = lockedMap(ctx);
  console.log(`upstream ${ctx.name}: target ${short(target)} (${commitDate(ctx, target)})`);
  for (const name of selectedSets(ctx, opts)) {
    const spec = specOf(ctx, name);
    const set = ctx.lock.fileSets[name];
    if (!set) {
      console.log(`\n${name}: not added. Run: node scripts/upstream/sync.ts add ${name}`);
      continue;
    }
    if (!commitExists(ctx, set.commit)) {
      console.log(
        `\n${name}: pinned commit ${short(set.commit)} is missing from the checkout. Re-clone without --depth.`,
      );
      continue;
    }
    const paths = [...new Set([...Object.keys(set.files), spec.from])];
    const since = git(ctx, ["rev-list", "--count", `${set.commit}..${target}`]).trim();
    const touching = git(ctx, [
      "rev-list",
      "--count",
      `${set.commit}..${target}`,
      "--",
      ...paths,
    ]).trim();
    const changed: string[] = [];
    const deleted: string[] = [];
    const modified: string[] = [];
    const missing: string[] = [];
    const unselected: string[] = [];
    for (const [up, e] of Object.entries(set.files)) {
      const blob = targetTree.files.get(up);
      if (blob === undefined) deleted.push(e.deletedUpstream ? `${up} (kept: we modified it)` : up);
      else if (blob !== e.upstreamBlob) changed.push(up);
      if (!selects(spec, up)) unselected.push(up);
      const state = fileState(ctx, set, up, e, vendored);
      if (state === "modified") modified.push(e.to);
      if (state === "missing") missing.push(e.to);
    }
    const added = fileSetFiles(spec, targetTree).files.filter((up) => !set.files[up]);
    const notCopied = fileSetFiles(spec, tree(ctx, set.commit)).files.filter(
      (up) => !set.files[up],
    );
    console.log(
      `\n${name}: pinned ${short(set.commit)} (${set.commitDate}), ${Object.keys(set.files).length} files`,
    );
    console.log(`  upstream commits since: ${since} (${touching} touch this file set)`);
    const list = (label: string, items: string[], always = true) => {
      if (!always && items.length === 0) return;
      console.log(`  ${label}: ${items.length}`);
      for (const item of items) console.log(`    ${item}`);
    };
    list("changed upstream", changed);
    list("new upstream (match the patterns)", added);
    list("deleted upstream", deleted);
    list("modified by us", modified);
    list("SELECTED BUT NOT COPIED at the pinned commit (run add)", notCopied, false);
    list("in the lock but no longer selected by the manifest", unselected, false);
    list("MISSING on disk", missing, false);
  }
  printIdeaLinks(ctx, target);
  return 0;
}

/** `// After t3code@<sha> <path>` comments: report when the source of an idea changed upstream. */
function printIdeaLinks(ctx: Ctx, target: string): void {
  const listed = spawnSync(
    "git",
    ["-C", REPO, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  ).stdout;
  const re = new RegExp(`After ${ctx.name}@([0-9a-f]{7,40}) (\\S+)`, "g");
  const links: string[] = [];
  for (const file of listed.split("\0")) {
    if (!file || file.startsWith("docs/") || file.startsWith(`${ctx.vendorDir}/`)) continue;
    if (!/\.(ts|tsx|js|jsx|mts|mjs|css)$/.test(file)) continue;
    const text = readIfExists(file);
    if (!text) continue;
    for (const m of text.matchAll(re)) {
      const sha = m[1] as string;
      const up = (m[2] as string).replace(/[.,;:)]+$/, "");
      if (!commitExists(ctx, sha)) {
        links.push(`  ${file}: ${up} @ ${sha} (commit not in checkout)`);
        continue;
      }
      const count = git(ctx, ["rev-list", "--count", `${sha}..${target}`, "--", up]).trim();
      if (count !== "0") links.push(`  ${file}: ${up} changed in ${count} commits since ${sha}`);
    }
  }
  if (links.length > 0) {
    console.log("\nidea links whose upstream source changed:");
    for (const l of links) console.log(l);
  }
}

function cmdDiff(ctx: Ctx, opts: Opts): number {
  const target = resolveCommit(ctx, opts.to ?? defaultTarget(ctx));
  const targetTree = tree(ctx, target);
  for (const name of selectedSets(ctx, opts)) {
    const spec = specOf(ctx, name);
    const set = ctx.lock.fileSets[name];
    if (!set) continue;
    const paths = [
      ...new Set([...Object.keys(set.files), ...fileSetFiles(spec, targetTree).files]),
    ].sort();
    console.log(`\n=== ${name}: ${short(set.commit)}..${short(target)}`);
    if (set.commit === target) {
      console.log("up to date");
      continue;
    }
    console.log(
      git(ctx, ["log", "--oneline", "--no-decorate", `${set.commit}..${target}`, "--", ...paths]) ||
        "(no commits)",
    );
    const diffArgs = [
      "diff",
      ...(opts.stat ? ["--stat"] : []),
      `${set.commit}..${target}`,
      "--",
      ...paths,
    ];
    process.stdout.write(git(ctx, diffArgs));
  }
  return 0;
}

function fileSetArg(ctx: Ctx, opts: Opts): string {
  const name = opts.positional[0] ?? opts.fileSet;
  if (!name) throw new UsageError(`${opts.command} needs a file set name`);
  specOf(ctx, name);
  return name;
}

/** Transform every file the set selects at a commit, without writing anything. */
function cmdDeps(ctx: Ctx, opts: Opts): number {
  const name = fileSetArg(ctx, opts);
  const spec = specOf(ctx, name);
  const commit = resolveCommit(
    ctx,
    opts.at ?? ctx.lock.fileSets[name]?.commit ?? defaultTarget(ctx),
  );
  const t = tree(ctx, commit);
  const { files: ups, links } = fileSetFiles(spec, t);
  if (ups.length === 0) fail(`file set ${name}: no files match at ${short(commit)}`);
  const vendored = lockedMap(ctx);
  for (const up of ups) vendored.set(up, targetPath(spec, up));
  const transformed = new Map<string, Transformed>();
  for (const up of ups) {
    const to = ctx.lock.fileSets[name]?.files[up]?.to ?? targetPath(spec, up);
    transformed.set(up, transform(ctx, up, to, t.files.get(up) as string, t.files, vendored));
  }
  console.log(`${name} @ ${short(commit)}: ${ups.length} files`);
  for (const link of links) console.log(`  skipped symlink ${link}`);
  const problems = printDepReport(depReport(ctx, spec, commit, transformed), spec);
  const hits = [...transformed].flatMap(([up, tr]) =>
    brandHits(ctx, targetPath(spec, up), up, tr.text),
  );
  if (hits.length > 0) {
    console.log("  BRAND words:");
    printBrandHits(hits);
  }
  return problems + hits.length > 0 ? 1 : 0;
}

/**
 * First copy of a file set, or copy what an existing file set selects but does not have yet
 * (files added to the manifest, or files a pull could not place), at its pinned commit.
 */
function cmdAdd(ctx: Ctx, opts: Opts): number {
  const name = fileSetArg(ctx, opts);
  const spec = specOf(ctx, name);
  const existing = ctx.lock.fileSets[name];
  if (existing && opts.at && resolveCommit(ctx, opts.at) !== existing.commit) {
    fail(`file set ${name} is pinned at ${short(existing.commit)}. Use pull --to to move it.`);
  }
  const target = existing ? existing.commit : resolveCommit(ctx, opts.at ?? defaultTarget(ctx));
  refuseUnresolved(ctx);
  const plans = planAll(ctx, new Map([[name, target]]));
  const plan = plans[0] as SetPlan;
  const brand = plans.flatMap((p) => p.brand);
  const copies = plan.actions.filter((a) => a.kind === "write" && a.verb === "new").length;
  if (!existing && copies === 0 && plan.collisions.length === 0)
    fail(`file set ${name}: no files match at ${short(target)}`);

  printPlan(plan, false);
  for (const other of plans.slice(1)) printPlan(other);
  const problems = printDepReport(depReport(ctx, spec, target, plan.transformed), spec);
  if (plan.collisions.length > 0) {
    console.log("\nNothing written. Files are already at those paths; move them away first.");
    return 1;
  }
  if (brand.length > 0) {
    console.log(
      "  BRAND words (never vendored; exclude the file, or allow the fragment in brandCheck.allow):",
    );
    printBrandHits(brand);
    console.log("\nNothing written.");
    return 1;
  }
  if (problems > 0 && !opts.force) {
    console.log(
      "\nNothing written. Fix the gaps and missing packages, or pass --force to copy anyway.",
    );
    return 1;
  }
  if (plans.every((p) => p.actions.length === 0)) {
    console.log(`\n${name}: nothing to add.`);
    return 0;
  }
  applyPlans(ctx, plans);
  const conflicts = plans.reduce((n, p) => n + p.conflicts, 0);
  if (conflicts > 0) console.log(`\n${conflicts} conflicts. Resolve the markers, then run check.`);
  console.log(`\nCopied ${copies} files. Review the diff, then commit:`);
  console.log(`  chore(upstream): add ${ctx.name} ${name} at ${short(target)}`);
  return conflicts > 0 ? 1 : 0;
}

function refuseUnresolved(ctx: Ctx): void {
  const unresolved = Object.values(ctx.lock.fileSets)
    .flatMap((set) => Object.values(set.files))
    .filter((e) => hasConflictMarkers(readIfExists(e.to) ?? ""))
    .map((e) => e.to);
  if (unresolved.length > 0) {
    fail(`resolve the conflict markers first:\n  ${unresolved.join("\n  ")}`);
  }
}

function cmdPull(ctx: Ctx, opts: Opts): number {
  if (opts.fetch !== false) git(ctx, ["fetch", "--quiet", "origin"]);
  const target = resolveCommit(ctx, opts.to ?? defaultTarget(ctx));
  const names = selectedSets(ctx, opts).filter((n) => ctx.lock.fileSets[n]);
  refuseUnresolved(ctx);
  const plans = planAll(ctx, new Map(names.map((n) => [n, target] as [string, string])));
  const brand = plans.flatMap((p) => p.brand);
  for (const plan of plans) {
    const from = plan.from;
    if (plan.primary && from && from !== target && !commitIsAncestor(ctx, from, target)) {
      plan.notes.push(`note: ${short(target)} is not a descendant of the pinned ${short(from)}`);
    }
    printPlan(plan);
  }
  if (brand.length > 0) {
    console.log(
      "\nBRAND words came in from upstream. Nothing written. Exclude the file, or allow the fragment:",
    );
    printBrandHits(brand);
    return 1;
  }
  applyPlans(ctx, plans);
  const conflicts = plans.reduce((n, p) => n + p.conflicts, 0);
  const collisions = plans.reduce((n, p) => n + p.collisions.length, 0);
  const gaps = plans.reduce((n, p) => n + p.gaps.length, 0);
  let missing = 0;
  for (const plan of plans) {
    const written = new Set(plan.actions.filter((a) => a.kind === "write").map((a) => a.up));
    const files = new Map([...plan.transformed].filter(([up]) => written.has(up)));
    const report = depReport(ctx, specOf(ctx, plan.name), plan.target, files);
    for (const [pkg, e] of report.packages) {
      if (e.ours) continue;
      missing++;
      console.log(`\n${plan.name}: MISSING npm package ${pkg} (upstream ${e.upstream ?? "?"})`);
    }
    for (const file of report.missingStandIns) {
      missing++;
      console.log(`\n${plan.name}: MISSING stand-in ${file}`);
    }
  }
  if (conflicts > 0) console.log(`\n${conflicts} conflicts. Resolve the markers, then run check.`);
  if (collisions > 0) {
    console.log(
      `\n${collisions} new files blocked by local files. Move them away, then run pull or add again.`,
    );
  }
  if (gaps > 0)
    console.log(
      `\n${gaps} imports point at upstream files we have not vendored. Add them to a file set or a stand-in.`,
    );
  console.log("\nThe script never commits. Read the diff and the upstream commit messages first.");
  return conflicts + collisions + gaps + missing > 0 ? 1 : 0;
}

function walk(repoDir: string): string[] {
  const full = abs(repoDir);
  if (!fs.existsSync(full)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const child = posix.join(repoDir, entry.name);
    if (entry.isDirectory()) out.push(...walk(child));
    else if (entry.isFile()) out.push(child);
  }
  return out;
}

/** For CI. Reads only this repo; the upstream checkout is not needed. */
function cmdCheck(ctx: Ctx): number {
  const errors: string[] = [];
  const license = posix.join(ctx.vendorDir, "LICENSE");
  if (!fs.existsSync(abs(license))) errors.push(`missing ${license}`);
  const locked = new Set<string>();
  let edited = 0;
  for (const [name, set] of Object.entries(ctx.lock.fileSets)) {
    const spec = ctx.manifest.fileSets[name];
    if (!spec) errors.push(`lock has file set ${name}, the manifest does not`);
    for (const [up, e] of Object.entries(set.files)) {
      locked.add(e.to);
      if (spec && !isUnder(e.to, spec.to))
        errors.push(`${e.to}: outside file set ${name} (${spec.to})`);
      const text = readIfExists(e.to);
      if (text === undefined) {
        errors.push(`${e.to}: in the lock, missing on disk (${up})`);
        continue;
      }
      if (headerAt(ctx, up, text) < 0) errors.push(`${e.to}: vendored header missing or changed`);
      if (hasConflictMarkers(text)) errors.push(`${e.to}: unresolved merge conflict markers`);
      if (sha256(text) !== e.copiedHash) edited++;
      for (const h of brandHits(ctx, e.to, up, text)) {
        errors.push(`${h.file}:${h.line}: brand word "${h.word}": ${h.text.slice(0, 100)}`);
      }
    }
  }
  for (const spec of Object.values(ctx.manifest.fileSets)) {
    for (const file of walk(spec.to)) {
      if (locked.has(file)) continue;
      if (hasHeaderMarker(ctx, readIfExists(file) ?? "")) {
        errors.push(`${file}: has a vendored header but is not in the lock`);
      }
    }
  }
  const files = locked.size;
  console.log(
    `${ctx.name}: ${Object.keys(ctx.lock.fileSets).length} file sets, ${files} files, ${edited} differ from their copy hash`,
  );
  for (const e of errors) console.log(`  ERROR ${e}`);
  return errors.length > 0 ? 1 : 0;
}

function cmdDrop(ctx: Ctx, opts: Opts): number {
  const name = fileSetArg(ctx, opts);
  const set = ctx.lock.fileSets[name];
  if (!set) fail(`file set ${name} is not in the lock`);
  const spec = specOf(ctx, name);
  const outside = Object.values(set.files).filter((e) => !isUnder(e.to, spec.to));
  if (outside.length > 0) {
    fail(
      `lock.json has entries outside ${spec.to}. Restore it from git:\n  ${outside.map((e) => e.to).join("\n  ")}`,
    );
  }
  if (!opts.force) {
    const vendored = lockedMap(ctx);
    const modified = Object.entries(set.files)
      .filter(([up, e]) => fileState(ctx, set, up, e, vendored) === "modified")
      .map(([, e]) => e.to);
    if (modified.length > 0) {
      fail(
        `these files have local edits; pass --force to delete them anyway:\n  ${modified.join("\n  ")}`,
      );
    }
  }
  const count = Object.keys(set.files).length;
  try {
    for (const [up, e] of Object.entries(set.files)) {
      removeRepoFile(e.to);
      delete set.files[up];
      removeEmptyDirs(posix.dirname(e.to), spec.to);
    }
    delete ctx.lock.fileSets[name];
  } finally {
    writeLock(ctx);
  }
  console.log(`Dropped ${name}: ${count} files removed.`);
  return 0;
}

// ---------------------------------------------------------------------------
// CLI

const HELP = `Copy and sync code from an upstream repo. Design: docs/design/11-upstream-vendoring.md

  node scripts/upstream/sync.ts <command> [file-set] [options]      (or: pnpm upstream ...)

Commands
  status [set]      Per file set: pinned commit, upstream commits since, files changed,
                    new or deleted upstream, files we modified. Read-only.
  diff [set]        Upstream commits and diff for the file sets' files. Read-only.
  deps <set>        What the file set imports: npm packages, gaps, stand-ins, brand words. Read-only.
  add <set>         First copy of a file set; for a file set already added, copy the files it
                    selects but does not have yet, at its pinned commit. Refuses on brand
                    words, and on gaps or missing packages unless --force.
  pull [set]        Sync to a newer upstream commit with a 3-way merge. Fetches first.
  check             For CI: headers, lock vs disk, brand words, LICENSE. Needs no checkout.
  drop <set>        Delete a file set's files and its lock entry (--force if edited).

Options
  --upstream <name>   vendor/<name>/ (default: t3code)
  --file-set <name>   same as naming the file set after the command
  --to <commit>       target for status, diff, pull (default: origin/HEAD of the checkout)
  --at <commit>       commit for the first add, and for deps (default: origin/HEAD)
  --fetch / --no-fetch  status: fetch first (default off); pull: fetch first (default on)
  --stat              diff: show a diffstat instead of the full diff
  --force             add: copy despite gaps; drop: delete edited files
`;

function parseArgs(argv: string[]): Opts {
  const opts: Opts = {
    command: argv[0] ?? "help",
    positional: [],
    upstream: "t3code",
    force: false,
    stat: false,
  };
  const needValue = (flag: string, value: string | undefined) => {
    if (!value || value.startsWith("--")) throw new UsageError(`${flag} needs a value`);
    return value;
  };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--upstream") opts.upstream = needValue(arg, argv[++i]);
    else if (arg === "--file-set") opts.fileSet = needValue(arg, argv[++i]);
    else if (arg === "--to") opts.to = needValue(arg, argv[++i]);
    else if (arg === "--at") opts.at = needValue(arg, argv[++i]);
    else if (arg === "--fetch") opts.fetch = true;
    else if (arg === "--no-fetch") opts.fetch = false;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--stat") opts.stat = true;
    else if (arg.startsWith("--")) throw new UsageError(`unknown option ${arg}`);
    else opts.positional.push(arg);
  }
  const takesSet = ["status", "diff", "deps", "add", "pull", "drop"].includes(opts.command);
  if (opts.positional.length > (takesSet ? 1 : 0)) {
    throw new UsageError(`too many arguments: ${opts.positional.join(" ")}`);
  }
  if (opts.positional[0] && opts.fileSet && opts.positional[0] !== opts.fileSet) {
    throw new UsageError(
      `two different file sets named: ${opts.positional[0]} and ${opts.fileSet}`,
    );
  }
  return opts;
}

function main(argv: string[]): number {
  const opts = parseArgs(argv);
  if (opts.command === "help" || opts.command === "--help" || opts.command === "-h") {
    console.log(HELP);
    return 0;
  }
  const commands: Record<string, (ctx: Ctx, opts: Opts) => number> = {
    status: cmdStatus,
    diff: cmdDiff,
    deps: cmdDeps,
    add: cmdAdd,
    pull: cmdPull,
    check: (ctx) => cmdCheck(ctx),
    drop: cmdDrop,
  };
  const run = commands[opts.command];
  if (!run) throw new UsageError(`unknown command "${opts.command}"`);
  return run(loadCtx(opts.upstream), opts);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n\n${HELP}`);
    process.exitCode = 2;
  } else {
    console.error(`sync: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
