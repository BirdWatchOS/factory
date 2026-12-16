"use client";
// The invitation page from the email: /invite/<token>. Public; the lookup and the accept need no
// session. It renders in the browser, which looks the invitation up.
import { usePrefetchQuery } from "@tanstack/react-query";
import { use } from "react";
import { browser } from "react-dom";

import { InviteAccept, inviteQuery } from "~/features/auth/invite-accept";
import { StandalonePage } from "~/features/auth/standalone-page";
import { useParams } from "~/lib/router";
import { useSession } from "~/lib/session";

export function InvitePage() {
  use(browser("The invitation is looked up in the browser."));
  const token = useParams().token ?? "";
  // The invitation loads beside the session, not after.
  usePrefetchQuery(inviteQuery(token));
  const { signedIn } = useSession();
  return (
    <StandalonePage width="wide">
      <InviteAccept signedIn={signedIn} token={token} />
    </StandalonePage>
  );
}
