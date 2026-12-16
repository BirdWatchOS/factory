import { type ReactNode, Suspense } from "react";

import { SignedIn } from "./signed-in";

// Every page under here needs a signed-in person. They render only in the browser: the server's
// static HTML holds just this blank frame, and the page asks the app's API for its data.
export default function SignedInLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div aria-busy="true" className="h-dvh bg-background" />}>
      <SignedIn>{children}</SignedIn>
    </Suspense>
  );
}
