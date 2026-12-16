/**
 * The version of a set of files: the runner's (with the Agent SDK version) or the supervisor's.
 * scripts/embed-runner.ts uses it to name what it embeds, and the supervisor uses it to check the
 * runner files it fetches from Redis before it installs them.
 *
 * Only node: built-ins: the runner and the supervisor run this file as is with Node's type
 * stripping.
 */
import { createHash } from "node:crypto";

/** The first 16 hex characters of a sha256 over each path and content (sorted by path), then extra. */
export function filesVersion(files: Readonly<Record<string, string>>, extra: string): string {
  const hash = createHash("sha256");
  for (const path of Object.keys(files).sort()) {
    hash
      .update(path)
      .update("\0")
      .update(files[path] ?? "")
      .update("\0");
  }
  hash.update(extra);
  return hash.digest("hex").slice(0, 16);
}
