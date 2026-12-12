// Builds T3 Code's web app (code/apps/web) for Factory's /code path and copies it into
// apps/factory/public/code, which Factory's own build then serves. apps/factory's "build"
// script runs this first. Set FACTORY_SKIP_CODE_BUILD=1 to skip it (the /code page then
// says the app was not built). Design: docs/code/README.md.
//
//   node scripts/code/build-web.ts
//
// The app runs in T3 Code's "hosted static" mode: it keeps its list of servers in the browser
// and connects straight to each one after pairing. VITE_HOSTED_APP_URL tells it where it lives.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "../..");
const CODE = path.join(REPO, "code");
const WEB = path.join(CODE, "apps/web");
const OUT = path.join(REPO, "apps/factory/public/code");
/** Every page load goes through Factory's /code route (sign-in check), not straight to this file. */
const SHELL = "_shell.html";

if (process.env.FACTORY_SKIP_CODE_BUILD === "1") {
  console.log("[code] FACTORY_SKIP_CODE_BUILD=1: skipping the /code web build.");
  process.exit(0);
}

function run(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  console.log("[code] " + cmd + " " + args.join(" "));
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  if (res.status !== 0) throw new Error(cmd + " " + args.join(" ") + " failed in " + cwd);
}

function siteUrl(): string {
  const explicit = process.env.FACTORY_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (production) return "https://" + production;
  return "http://localhost:3000";
}

// code/ pins its own pnpm (packageManager in code/package.json); corepack or pnpm's own version
// switching picks it. Only the web app and the build helpers it imports, as upstream's own
// Vercel build does (after t3code@cba2f06 apps/web/vercel.ts, which the copy leaves out).
run(
  "pnpm",
  [
    "install",
    "--frozen-lockfile",
    "--ignore-scripts",
    "--filter",
    "@t3tools/scripts...",
    "--filter",
    "@t3tools/web...",
  ],
  CODE,
);

const hostedAppUrl = siteUrl() + "/code";
run(path.join(WEB, "node_modules/.bin/vp"), ["build", "--base=/code/"], WEB, {
  VITE_HOSTED_APP_URL: hostedAppUrl,
  // Source maps would double the upload (about 120 MB) and nobody reads them here.
  T3CODE_WEB_SOURCEMAP: "0",
});

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(WEB, "dist"), OUT, { recursive: true });
fs.renameSync(path.join(OUT, "index.html"), path.join(OUT, SHELL));

// Vite points the page at /code/manifest.webmanifest, but copies the file itself as it is. Its
// paths start at the site's root, where Factory has no icons and its own pages. So an app added to
// a home screen would open Factory's root, without icons. Factory's copy uses /code paths instead.
const manifestFile = path.join(OUT, "manifest.webmanifest");
const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")) as {
  icons?: Array<{ src: string }>;
};
const webManifest = {
  ...manifest,
  id: "/code/",
  start_url: "/code/",
  scope: "/code/",
  icons: manifest.icons?.map((icon) =>
    icon.src.startsWith("/") ? { ...icon, src: "/code" + icon.src } : icon,
  ),
};
fs.writeFileSync(manifestFile, JSON.stringify(webManifest, null, 2) + "\n");

console.log("[code] Built for " + hostedAppUrl + " into " + path.relative(REPO, OUT) + ".");
