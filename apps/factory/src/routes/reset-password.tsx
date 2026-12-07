// Chooses a new password from a reset email's link: /reset-password?token=<token>.
// Better Auth's own redirect (GET /api/auth/reset-password/<token>) adds ?error=INVALID_TOKEN for
// an expired link, so that lands here too.
import { createFileRoute } from "@tanstack/react-router";

import { ResetLinkInvalid, ResetPasswordForm } from "~/features/auth/reset-password-form";
import { StandalonePage } from "~/features/auth/standalone-page";

export interface ResetPasswordSearch {
  token?: string;
  error?: string;
}

export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>): ResetPasswordSearch => {
    const out: ResetPasswordSearch = {};
    if (typeof search.token === "string" && search.token.length > 0) out.token = search.token;
    if (typeof search.error === "string") out.error = search.error;
    return out;
  },
  // No referrer meta: "no-referrer" would send Origin: null on the reset POST, which Better Auth's
  // origin check refuses. The browser default already sends other sites only our origin.
  head: () => ({ meta: [{ title: "Choose a new password · Factory" }] }),
  component: ResetPassword,
});

function ResetPassword() {
  const { token, error } = Route.useSearch();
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
