// Checks on what a request sends. Pure functions: no disk, no network.

/** Request bodies are at most 4 KB. */
export const MAX_BODY_BYTES = 4096;

const DEFAULT_LABEL = "Factory";

/** A request body as an object. An empty body counts as {}; null when it is not a JSON object. */
export function jsonObject(body) {
  if (body.trim() === "") return {};
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
}

/**
 * "owner/name" as {owner, name, repo}, or null when it cannot be a GitHub repo. The two parts
 * become a folder path and a clone address, so nothing but these characters gets through.
 */
export function parseRepo(value) {
  if (typeof value !== "string" || value.length > 150) return null;
  const parts = value.split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0];
  const name = parts[1].endsWith(".git") ? parts[1].slice(0, -4) : parts[1];
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner)) return null;
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || /^\.+$/.test(name)) return null;
  return { owner, name, repo: `${owner}/${name}` };
}

/**
 * A code pasted from Claude's sign-in page: one line of printable characters without spaces, at
 * most 1024 long, with a "#" inside.
 */
export function isClaudeCode(value) {
  return (
    typeof value === "string" && value.length <= 1024 && /^[\x21-\x7e]+#[\x21-\x7e]+$/.test(value)
  );
}

/**
 * The label of POST /__factory/pair, from its optional body {label}: {label}, or {error} with
 * the text that route has always answered.
 */
export function pairLabel(body) {
  if (body.trim() === "") return { label: DEFAULT_LABEL };
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { error: "invalid JSON" };
  }
  const label = parsed?.label;
  if (label === undefined || label === null) return { label: DEFAULT_LABEL };
  if (typeof label !== "string") return { error: "label must be a string" };
  // Printable text only, at most 64 characters.
  const clean = label
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 64);
  return { label: clean === "" ? DEFAULT_LABEL : clean };
}
