"use client";
import { useRouter } from "next/navigation";
import { type ReactNode, use, useEffect } from "react";
import { browser } from "react-dom";

import { LiveUpdatesProvider } from "~/data/live-updates";
import { useRememberSettingsReturn } from "~/features/settings/return-path";
import { stringifySearch } from "~/lib/router";
import { useSession, useUi } from "~/lib/session";
import { TimeZoneProvider } from "~/lib/time";

// Every page under here needs a signed-in person, and keeps its data live (data/live-updates.tsx).
// Someone signed out goes to /sign-in, which brings them back here afterwards.
export function SignedIn({ children }: { children: ReactNode }) {
  use(browser("The signed-in pages read the session and the remembered layout in the browser."));
  const session = useSession();
  const ui = useUi();
  if (!session.signedIn) return <ToSignIn />;
  return (
    <TimeZoneProvider value={ui.tz}>
      <LiveUpdatesProvider>
        <RememberSettingsReturn />
        {children}
      </LiveUpdatesProvider>
    </TimeZoneProvider>
  );
}

/** Settings' Back link returns to the last page outside Settings. */
function RememberSettingsReturn(): null {
  useRememberSettingsReturn();
  return null;
}

function ToSignIn(): null {
  const router = useRouter();
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    router.replace(`/sign-in${stringifySearch({ redirect: pathname + search + hash })}`);
  }, [router]);
  return null;
}
