import type { Metadata } from "next";
import { Suspense } from "react";

import { ForgotPasswordPage } from "./forgot-password-page";

export const metadata: Metadata = { title: "Reset your password · Factory" };

export default function Page() {
  return (
    <Suspense>
      <ForgotPasswordPage />
    </Suspense>
  );
}
