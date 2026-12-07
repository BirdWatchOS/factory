// Asks for a password reset email. Public: the person is signed out.
import { createFileRoute } from "@tanstack/react-router";

import { ForgotPasswordForm } from "~/features/auth/forgot-password-form";
import { StandalonePage } from "~/features/auth/standalone-page";

export const Route = createFileRoute("/forgot-password")({
  validateSearch: (search: Record<string, unknown>): { email?: string } =>
    typeof search.email === "string" && search.email.length <= 254 ? { email: search.email } : {},
  head: () => ({ meta: [{ title: "Reset your password · Factory" }] }),
  component: ForgotPassword,
});

function ForgotPassword() {
  const { email } = Route.useSearch();
  return (
    <StandalonePage>
      <ForgotPasswordForm initialEmail={email ?? ""} />
    </StandalonePage>
  );
}
