import type { Metadata } from "next";
import { Suspense } from "react";

import { ResetPasswordPage } from "./reset-password-page";

// No referrer meta: "no-referrer" would send Origin: null on the reset POST, which Better Auth's
// origin check refuses. The browser default already sends other sites only our origin.
export const metadata: Metadata = { title: "Choose a new password · Factory" };

export default function Page() {
  return (
    <Suspense>
      <ResetPasswordPage />
    </Suspense>
  );
}
