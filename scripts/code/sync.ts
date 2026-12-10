// Copy T3 Code's server and web app into code/, then apply our changes.
// Design: docs/code/README.md (the copy) and docs/design/11-upstream-vendoring.md (copying in general).
//
//   node scripts/code/sync.ts <command>   (or: pnpm code <command>)
//
// Commands:
//   pull [<commit>]  Rebuild code/ from the pinned upstream commit (or a new one), then refresh
//                    code/pnpm-lock.yaml. Overwrites code/: run "save" first to keep edits.
//   check            Rebuild in a temp folder and fail if code/ differs (an edit with no patch).
//   diff             Print edits in code/ that no patch records yet.
//   save <name>      Record those edits as vendor/t3code/code-patches/<name>.patch (or update it).
//   status           The pinned commit, and how many upstream commits touch the copied paths since.
//
// The result of every command is: upstream files at the commit (manifest "include" minus
// "exclude"), then our whole files from the overlay folder, then the "rename" rules, then each
// patch in name order. Nothing here commits. Runs on Node 24+ with type stripping.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "../..");
const MANIFEST_PATH = path.join(REPO, "vendor/t3code/code.jsonc");

type Manifest = {
  upstream: { checkout: string; commit: string; commitDate: string };
  to: string;
  include: string[];
  exclude: string[];
  overlay: string;
  rename: { files: string[]; replace: [string, string][] }[];
  patches: string;
  generated: string[];
  ignore: string[];
};

function readManifest(): Manifest {
  const text = fs.readFileSync(MANIFEST_PATH, "utf8");
  // JSONC: drop // comments that start a line, and trailing commas.
  const json = text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n")
    .replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(json) as Manifest;
}

function run(cmd: string, args: string[], opts: { cwd?: string; input?: Buffer | string } = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd ?? REPO,
    input: opts.input,
    maxBuffer: 1024 * 1024 * 1024,
    encoding: "buffer",
  });
  if (res.status !== 0) {
    const err = res.stderr?.toString() || res.stdout?.toString() || String(res.error);
    throw new Error(cmd + " " + args.join(" ") + " failed:\n" + err);
  }
  return res.stdout;
}

function git(cwd: string, args: string[], input?: Buffer | string) {
  return run("git", args, { cwd, ...(input === undefined ? {} : { input }) });
}

/** Every file under dir (posix, relative), skipping ignored folder names. */
function listFiles(dir: string, ignore: Set<string>): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (ignore.has(entry.name)) continue;
      const child = rel ? rel + "/" + entry.name : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() || entry.isSymbolicLink()) out.push(child);
    }
  };
  if (fs.existsSync(dir)) walk("");
  return out.sort();
}

function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
        i += glob[i + 2] === "/" ? 2 : 1;
      } else re += "[^/]*";
    } else if (c === "{") {
      const end = glob.indexOf("}", i);
      re +=
        "(?:" +
        glob
          .slice(i + 1, end)
          .split(",")
          .map(escapeRe)
          .join("|") +
        ")";
      i = end;
    } else re += escapeRe(c);
  }
  return new RegExp("^" + re + "$");
}

function escapeRe(s: string) {
  return s.replace(/[.+?^$()|[\]\\]/g, "\\$&");
}

function matchesAny(file: string, globs: string[]) {
  return globs.some((g) => globToRegExp(g).test(file));
}

/** Upstream files at the commit, our overlay, the rename rules and the patches, in a temp folder. */
function build(manifest: Manifest, opts: { patches: boolean }): string {
  const checkout = path.join(REPO, manifest.upstream.checkout);
  const commit = manifest.upstream.commit;
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "factory-code-"));

  // 1. Upstream files. git archive reads the checkout's object store; it never writes to it.
  const tar = git(checkout, ["archive", "--format=tar", commit, "--", ...manifest.include]);
  run("tar", ["-x", "-C", staging], { input: tar });
  for (const file of listFiles(staging, new Set())) {
    if (matchesAny(file, manifest.exclude)) fs.rmSync(path.join(staging, file));
  }

  // 2. Our whole files: new files, and upstream files we replace outright (brand assets).
  const overlay = path.join(REPO, manifest.overlay);
  for (const file of listFiles(overlay, new Set())) {
    if (file === "README.md") continue;
    fs.mkdirSync(path.dirname(path.join(staging, file)), { recursive: true });
    fs.copyFileSync(path.join(overlay, file), path.join(staging, file));
  }

  // 3. Rename rules: T3 Code's name becomes ours in what people read.
  const all = listFiles(staging, new Set());
  for (const rule of manifest.rename) {
    for (const file of all.filter((f) => matchesAny(f, rule.files))) {
      const full = path.join(staging, file);
      const before = fs.readFileSync(full, "utf8");
      let after = before;
      for (const [from, to] of rule.replace) after = after.split(from).join(to);
      if (after !== before) fs.writeFileSync(full, after);
    }
  }

  // 4. Our patches, in name order.
  if (opts.patches) {
    const dir = path.join(REPO, manifest.patches);
    const patches = fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter((f) => f.endsWith(".patch"))
          .sort()
      : [];
    for (const patch of patches) {
      try {
        git(staging, ["apply", "--whitespace=nowarn", path.join(dir, patch)]);
      } catch (error) {
        throw new Error("Patch " + patch + " no longer applies. " + (error as Error).message, {
          cause: error,
        });
      }
    }
  }
  return staging;
}

/** Files that differ between the rebuilt tree and code/, ignoring generated and ignored paths. */
function compare(manifest: Manifest, staging: string) {
  const ignore = new Set(manifest.ignore);
  const target = path.join(REPO, manifest.to);
  const a = listFiles(staging, ignore).filter((f) => !manifest.generated.includes(f));
  const b = listFiles(target, ignore).filter((f) => !manifest.generated.includes(f));
  const bSet = new Set(b);
  const aSet = new Set(a);
  const changed = a.filter(
    (f) =>
      bSet.has(f) &&
      !fs.readFileSync(path.join(staging, f)).equals(fs.readFileSync(path.join(target, f))),
  );
  return {
    missing: a.filter((f) => !bSet.has(f)),
    extra: b.filter((f) => !aSet.has(f)),
    changed,
  };
}

/** A git diff from the rebuilt tree to code/ for the given files. */
function diffAgainst(manifest: Manifest, staging: string, exceptPatch?: string): string {
  // Rebuild without the patch being replaced, so "save" can update a patch in place.
  const base = exceptPatch ? buildExcept(manifest, exceptPatch) : staging;
  git(base, ["init", "-q"]);
  git(base, ["add", "-A"]);
  git(base, ["-c", "user.name=sync", "-c", "user.email=sync@localhost", "commit", "-qm", "base"]);
  const target = path.join(REPO, manifest.to);
  const ignore = new Set(manifest.ignore);
  for (const file of listFiles(base, new Set([".git"]))) {
    if (!fs.existsSync(path.join(target, file)) && !manifest.generated.includes(file)) {
      fs.rmSync(path.join(base, file));
    }
  }
  for (const file of listFiles(target, ignore)) {
    if (manifest.generated.includes(file)) continue;
    fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
    fs.copyFileSync(path.join(target, file), path.join(base, file));
  }
  git(base, ["add", "-A"]);
  return git(base, ["diff", "--cached", "--binary"]).toString();
}

function buildExcept(manifest: Manifest, patchName: string): string {
  const dir = path.join(REPO, manifest.patches);
  const hidden = path.join(os.tmpdir(), "factory-code-held-" + patchName + "-" + process.pid);
  const file = path.join(dir, patchName + ".patch");
  const had = fs.existsSync(file);
  if (had) fs.renameSync(file, hidden);
  try {
    return build(manifest, { patches: true });
  } finally {
    if (had) fs.renameSync(hidden, file);
  }
}

function writeTree(manifest: Manifest, staging: string) {
  const target = path.join(REPO, manifest.to);
  const ignore = new Set(manifest.ignore);
  const want = new Set(listFiles(staging, new Set()));
  for (const file of listFiles(target, ignore)) {
    if (!want.has(file) && !manifest.generated.includes(file)) fs.rmSync(path.join(target, file));
  }
  for (const file of want) {
    const to = path.join(target, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(staging, file), to);
    fs.chmodSync(to, fs.statSync(path.join(staging, file)).mode);
  }
}

function saveManifestCommit(commit: string, date: string) {
  const text = fs.readFileSync(MANIFEST_PATH, "utf8");
  const next = text
    .replace(/"commit": "[0-9a-f]+"/, '"commit": "' + commit + '"')
    .replace(/"commitDate": "[^"]*"/, '"commitDate": "' + date + '"');
  fs.writeFileSync(MANIFEST_PATH, next);
}

const [command, arg] = process.argv.slice(2);
const manifest = readManifest();

switch (command) {
  case "pull": {
    if (arg) {
      const checkout = path.join(REPO, manifest.upstream.checkout);
      const full = git(checkout, ["rev-parse", arg]).toString().trim();
      const date = git(checkout, ["show", "-s", "--format=%cs", full]).toString().trim();
      saveManifestCommit(full, date);
      manifest.upstream.commit = full;
    }
    const staging = build(manifest, { patches: true });
    writeTree(manifest, staging);
    fs.rmSync(staging, { recursive: true, force: true });
    // The upstream lockfile names apps we do not copy; pnpm drops them and keeps every version.
    const lock = spawnSync("pnpm", ["install", "--lockfile-only", "--ignore-scripts"], {
      cwd: path.join(REPO, manifest.to),
      stdio: "inherit",
    });
    if (lock.status !== 0) throw new Error("pnpm install --lockfile-only failed in " + manifest.to);
    console.log("code/ rebuilt from " + manifest.upstream.commit.slice(0, 10) + ".");
    break;
  }
  case "check": {
    const staging = build(manifest, { patches: true });
    const result = compare(manifest, staging);
    fs.rmSync(staging, { recursive: true, force: true });
    const problems = [
      ...result.changed.map((f) => "changed with no patch: " + f),
      ...result.missing.map((f) => "missing: " + f),
      ...result.extra.map((f) => "not from upstream, the overlay or a patch: " + f),
    ];
    if (problems.length > 0) {
      console.error(problems.join("\n"));
      console.error("Record edits with: pnpm code save <name>");
      process.exit(1);
    }
    console.log(
      "code/ matches upstream " + manifest.upstream.commit.slice(0, 10) + " plus our changes.",
    );
    break;
  }
  case "diff": {
    const staging = build(manifest, { patches: true });
    process.stdout.write(diffAgainst(manifest, staging));
    break;
  }
  case "save": {
    if (!arg || !/^[0-9]{4}-[a-z0-9-]+$/.test(arg)) {
      throw new Error("Usage: save <NNNN-short-name>, for example 0004-factory-servers");
    }
    const staging = build(manifest, { patches: true });
    const diff = diffAgainst(manifest, staging, arg);
    const file = path.join(REPO, manifest.patches, arg + ".patch");
    if (diff.trim() === "") {
      if (fs.existsSync(file)) fs.rmSync(file);
      console.log("No edits for " + arg + ".");
      break;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, diff);
    console.log("Saved " + path.relative(REPO, file) + ".");
    break;
  }
  case "status": {
    const checkout = path.join(REPO, manifest.upstream.checkout);
    const head = git(checkout, ["rev-parse", "HEAD"]).toString().trim();
    const ahead = git(checkout, [
      "rev-list",
      "--count",
      manifest.upstream.commit + ".." + head,
      "--",
      ...manifest.include,
    ])
      .toString()
      .trim();
    console.log(
      "Pinned: " +
        manifest.upstream.commit.slice(0, 10) +
        " (" +
        manifest.upstream.commitDate +
        ")",
    );
    console.log(
      "Checkout HEAD: " + head.slice(0, 10) + ", " + ahead + " newer commits touch copied paths.",
    );
    break;
  }
  default:
    console.log("Usage: node scripts/code/sync.ts <pull [commit]|check|diff|save <name>|status>");
    process.exit(command ? 1 : 0);
}
