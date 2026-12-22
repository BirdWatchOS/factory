import { type ReactNode, Suspense } from "react";

import { FrameMarksSync } from "~/shell/frame-marks";
import { FrameSkeleton } from "~/shell/frame-skeleton";

import { SignedIn } from "./signed-in";

// Every page under here needs a signed-in person. They render only in the browser: the server's
// static HTML holds just the loading frame (a board page's sidebar and top bar as skeletons, a
// plain background elsewhere), and the page asks the app's API for its data. FrameMarksSync sits
// outside the frame's boundary, so the frame draws the page you moved to when it shows again.
export default function SignedInLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense fallback={null}>
        <FrameMarksSync />
      </Suspense>
      <Suspense fallback={<FrameSkeleton />}>
        <SignedIn>{children}</SignedIn>
      </Suspense>
    </>
  );
}
