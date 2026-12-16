import type { Metadata } from "next";
import { Suspense } from "react";

import { SignInPage } from "./sign-in-page";

export const metadata: Metadata = { title: "Sign in · Factory" };

export default function Page() {
  // The form reads the address's search (who is signing in, and where to go next) in the browser.
  return (
    <Suspense>
      <SignInPage />
    </Suspense>
  );
}
