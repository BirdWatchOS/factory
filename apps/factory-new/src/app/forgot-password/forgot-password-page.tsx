"use client";
// Asks for a password reset email. Public: the person is signed out.
import { ForgotPasswordForm } from "~/features/auth/forgot-password-form";
import { StandalonePage } from "~/features/auth/standalone-page";
import { type Search, useSearch } from "~/lib/router";

function validateForgotSearch(search: Search): { email?: string } {
  return typeof search.email === "string" && search.email.length <= 254
    ? { email: search.email }
    : {};
}

export function ForgotPasswordPage() {
  const { email } = useSearch(validateForgotSearch);
  return (
    <StandalonePage>
      <ForgotPasswordForm initialEmail={email ?? ""} />
    </StandalonePage>
  );
}
