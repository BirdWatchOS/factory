// Where a project's folder goes: <projects>/<owner>/<repo>. Pure functions: projects.mjs reads
// the disk and hands the entries in.
import { isAbsolute, relative, resolve, sep } from "node:path";

/** True when path is inside dir (and is not dir itself), judged by the two paths' text. */
export function isInside(dir, path) {
  const rel = relative(resolve(dir), resolve(path));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * The entry to use for a wanted name: the same name, else one that differs only in letter case
 * (GitHub ignores case, a Linux disk does not). Null when there is none.
 */
export function sameIgnoringCase(entries, wanted) {
  if (entries.includes(wanted)) return wanted;
  const lower = wanted.toLowerCase();
  return entries.filter((entry) => entry.toLowerCase() === lower).sort()[0] ?? null;
}

/**
 * The folder for a repo: <root>/<owner>/<name>, resolved. Null unless it is exactly two folders
 * below root.
 */
export function projectFolder(root, owner, name) {
  const base = resolve(root);
  const path = resolve(base, owner, name);
  if (!isInside(base, path)) return null;
  return relative(base, path).split(sep).length === 2 ? path : null;
}
