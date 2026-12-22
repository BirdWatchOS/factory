"use client";
import { type ReactNode, use, useEffect } from "react";
import { browser } from "react-dom";

import { AvatarNamesContext } from "~/components/avatar";
import { LiveUpdatesProvider } from "~/data/live-updates";
import { useActorNames } from "~/features/chat/queries";
import { PhotosProvider } from "~/features/files/photos";
import { useRememberSettingsReturn } from "~/features/settings/return-path";
import { stringifySearch } from "~/lib/router";
import { useSession } from "~/lib/session";
import { TimeZoneProvider } from "~/lib/time";
import { NewVersionHost } from "~/shell/new-version-host";
import { UploadsHost } from "~/shell/upload-status";

// Every page under here needs a signed-in person, keeps its data live (data/live-updates.tsx) and
// shows people's profile photos (features/files/photos.tsx) and their names' initials. Someone signed out goes to /sign-in,
// which brings them back here afterwards. The tab's uploads and waiting sends carry on across these
// pages (shell/upload-status.tsx, UploadsHost). NewVersionHost tells a tab left open across a
// release what a reload would lose, so it reloads on its own only when nothing is lost.
export function SignedIn({ children }: { children: ReactNode }) {
  use(browser("The signed-in pages read the session and the remembered layout in the browser."));
  const session = useSession();
  if (!session.signedIn) return <ToSignIn />;
  return (
    <TimeZoneProvider>
      <LiveUpdatesProvider>
        <PhotosProvider>
          <AvatarNames>
            <RememberSettingsReturn />
            <UploadsHost />
            <NewVersionHost />
            {children}
          </AvatarNames>
        </PhotosProvider>
      </LiveUpdatesProvider>
    </TimeZoneProvider>
  );
}

/** Display names for every avatar's initial (components/avatar.tsx). */
function AvatarNames({ children }: { children: ReactNode }) {
  return <AvatarNamesContext value={useActorNames()}>{children}</AvatarNamesContext>;
}

/** Settings' Back link returns to the last page outside Settings. */
function RememberSettingsReturn(): null {
  useRememberSettingsReturn();
  return null;
}

/**
 * A full page load, not a client navigation: this tab's memory of the last session (its data,
 * its uploads, the images it kept) goes with the old page.
 */
function ToSignIn(): null {
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    window.location.replace(`/sign-in${stringifySearch({ redirect: pathname + search + hash })}`);
  }, []);
  return null;
}
