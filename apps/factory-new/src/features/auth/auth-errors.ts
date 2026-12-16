// Plain words for what Better Auth answers. The client methods return { data, error } with
// error = { code, message, status }; codes are from @better-auth/core (BASE_ERROR_CODES) in
// better-auth 1.7.30.
export interface AuthClientError {
  code?: string | undefined;
  message?: string | undefined;
  status?: number | undefined;
}

const KNOWN: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match an account.",
  INVALID_PASSWORD: "That is not your current password.",
  INVALID_TOKEN: "This link has expired or was already used.",
  PASSWORD_TOO_SHORT: "Use at least 12 characters.",
  PASSWORD_TOO_LONG: "Use at most 128 characters.",
  USER_NOT_FOUND: "There is no account for this link.",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "This account has no password yet.",
};

export const OFFLINE_TEXT = "Factory could not be reached. Check your connection and try again.";
export const RATE_LIMIT_TEXT = "Too many tries. Wait a minute, then try again.";

/**
 * The sentence to show for a failed auth call. `overrides` replaces the text for a code, for
 * screens that know more about what it means there.
 */
export function authErrorText(
  error: AuthClientError | null | undefined,
  fallback: string,
  overrides: Readonly<Record<string, string>> = {},
): string {
  if (!error) return fallback;
  if (error.status === 429) return RATE_LIMIT_TEXT;
  if (error.status === 0) return OFFLINE_TEXT;
  const code = error.code ?? "";
  return overrides[code] ?? KNOWN[code] ?? (error.message?.trim() || fallback);
}

/** The text for an exception thrown by a client call (the network, not the server). */
export function thrownAuthErrorText(error: unknown, fallback: string): string {
  if (error instanceof TypeError) return OFFLINE_TEXT;
  return error instanceof Error && error.message ? error.message : fallback;
}
