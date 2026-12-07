// Sign in with email and password. Signed-in visitors go straight on to where they were headed.
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { CircleCheckIcon } from "lucide-react";

import { SignInForm } from "~/features/auth/sign-in-form";
import {
  StandaloneFooter,
  StandalonePage,
  StandalonePageHeader,
} from "~/features/auth/standalone-page";

export interface SignInSearch {
  /** A path on this site to open after signing in. */
  redirect?: string;
  /** Fills the email field (from an invitation or a reset). */
  email?: string;
  /** The password was just reset: say so above the form. */
  reset?: boolean;
}

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): SignInSearch => {
    const out: SignInSearch = {};
    if (typeof search.redirect === "string") out.redirect = search.redirect;
    if (typeof search.email === "string" && search.email.length <= 254) out.email = search.email;
    if (search.reset === true || search.reset === "true" || search.reset === 1) out.reset = true;
    return out;
  },
  beforeLoad: ({ context, search }) => {
    if (context.isAuthenticated) throw redirect({ href: safeRedirect(search.redirect) });
  },
  head: () => ({ meta: [{ title: "Sign in · Factory" }] }),
  component: SignIn,
});

function safeRedirect(target: string | undefined): string {
  return target && target.startsWith("/") && !target.startsWith("//") ? target : "/board";
}

function SignIn() {
  const search = Route.useSearch();
  return (
    <StandalonePage>
      <StandalonePageHeader
        description="Use the email and password of your Factory account."
        title="Sign in to Factory"
      />
      {search.reset ? (
        <Alert className="mt-6" role="status" variant="success">
          <CircleCheckIcon />
          <AlertDescription>Your password is changed. Sign in with the new one.</AlertDescription>
        </Alert>
      ) : null}
      <SignInForm initialEmail={search.email ?? ""} redirectTo={safeRedirect(search.redirect)} />
      <StandaloneFooter>No account? Ask a board owner to invite you.</StandaloneFooter>
    </StandalonePage>
  );
}
