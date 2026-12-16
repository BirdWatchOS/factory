import type { Metadata } from "next";
import { Suspense } from "react";

import { InvitePage } from "./invite-page";

// Each invitation's page is built on its first visit; the build needs one address to start from.
export function generateStaticParams() {
  return [{ token: "example" }];
}

export const metadata: Metadata = { title: "Join Factory" };

export default function Page() {
  return (
    <Suspense>
      <InvitePage />
    </Suspense>
  );
}
