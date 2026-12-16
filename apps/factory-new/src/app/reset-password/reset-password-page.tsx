"use client";
// Chooses a new password from a reset email's link: /reset-password?token=<token>.
// Better Auth's own redirect (GET /api/auth/reset-password/<token>) adds ?error=INVALID_TOKEN for
// an expired link, so that lands here too.
import { ResetLinkInvalid, ResetPasswordForm } from "~/features/auth/reset-password-form";
import { StandalonePage } from "~/features/auth/standalone-page";
import { type Search, useSearch } from "~/lib/router";

export interface ResetPasswordSearch {
  token?: string;
  error?: string;
}

function validateResetSearch(search: Search): ResetPasswordSearch {
  const out: ResetPasswordSearch = {};
  if (typeof search.token === "string" && search.token.length > 0) out.token = search.token;
  if (typeof search.error === "string") out.error = search.error;
  return out;
}

export function ResetPasswordPage() {
  const { token, error } = useSearch(validateResetSearch);
  return (
    <StandalonePage>
      {error ? (
        <ResetLinkInvalid reason="expired" />
      ) : token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <ResetLinkInvalid reason="missing" />
      )}
    </StandalonePage>
  );
}
