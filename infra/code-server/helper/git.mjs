// What a failed "git clone" means, read from its stderr. Pure functions.

// "https://user:password@host" and "https://token@host".
const ADDRESS_LOGIN = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
// GitHub's token shapes: ghp_, gho_, ghu_, ghs_, ghr_ and github_pat_.
const GITHUB_TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/g;

/** Hides the login in an address and anything that looks like a GitHub token. */
export function maskSecrets(text) {
  return text.replace(ADDRESS_LOGIN, "$1***@").replace(GITHUB_TOKEN, "***");
}

/**
 * git's last line, safe to show to a person: one line, secrets masked, at most 300 characters.
 * Progress lines end in a carriage return, so that ends a line too.
 */
export function lastLine(stderr) {
  const lines = stderr
    .split(/[\r\n]+/)
    .map((line) => line.replace(/[\p{Cc}\p{Cf}]/gu, "").trim())
    .filter((line) => line !== "");
  const line = lines.at(-1);
  // Mask before cutting: a cut could leave the start of a token that no longer looks like one.
  return line === undefined ? null : maskSecrets(line).slice(0, 300);
}

/** Why a clone failed, as {error, detail}. Only "failed" has a detail: git's last line. */
export function cloneError(stderr) {
  // 403: GitHub knows the sign-in and still refuses, as for an organization that wants single
  // sign-on. Trying again does not help there. The other HTTP errors (429, 5xx) are "network".
  if (
    /could not read Username|Authentication failed|Repository not found|returned error: 403/.test(
      stderr,
    )
  ) {
    return { error: "not_found_or_private", detail: null };
  }
  if (/No space left on device/.test(stderr)) return { error: "disk_full", detail: null };
  if (/Could not resolve host|unable to access/.test(stderr)) {
    return { error: "network", detail: null };
  }
  return { error: "failed", detail: lastLine(stderr) };
}
