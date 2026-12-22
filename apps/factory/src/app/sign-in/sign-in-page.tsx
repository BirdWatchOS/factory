"use client";
// Sign in with email and password. Signed-in visitors go straight on to where they were headed.
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { useQuery } from "@tanstack/react-query";
import { CircleCheckIcon } from "lucide-react";
import { useEffect } from "react";

import { SignInForm } from "~/features/auth/sign-in-form";
import {
  StandaloneFooter,
  StandalonePage,
  StandalonePageHeader,
} from "~/features/auth/standalone-page";
import { type Search, useSearch } from "~/lib/router";
import { sameSitePath } from "~/lib/same-site-path";
import { sessionQuery } from "~/lib/session";

export interface SignInSearch {
  /** A path on this site to open after signing in. */
  redirect?: string;
  /** Fills the email field (from an invitation or a reset). */
  email?: string;
  /** The password was just reset: say so above the form. */
  reset?: boolean;
}

function validateSignInSearch(search: Search): SignInSearch {
  const out: SignInSearch = {};
  if (typeof search.redirect === "string") out.redirect = search.redirect;
  if (typeof search.email === "string" && search.email.length <= 254) out.email = search.email;
  if (search.reset === true || search.reset === "true" || search.reset === 1) out.reset = true;
  return out;
}

export function SignInPage() {
  const search = useSearch(validateSignInSearch);
  // Only a page on this site, read the way the browser reads it (lib/same-site-path.ts).
  const target = sameSitePath(search.redirect) ?? "/board";
  // Someone already signed in goes straight on to where they were headed, with a full page load
  // like every sign-in, so the session starts on a page of its own.
  const signedIn = useQuery(sessionQuery).data?.signedIn === true;
  useEffect(() => {
    if (signedIn) window.location.replace(target);
  }, [signedIn, target]);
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
      <SignInForm initialEmail={search.email ?? ""} redirectTo={target} />
      <StandaloneFooter>No account? Ask a board owner to invite you.</StandaloneFooter>
    </StandalonePage>
  );
}
