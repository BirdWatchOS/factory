// The invitation page from the email: /invite/<token>. Public; the lookup and the accept need no
// session (the root starts the Convex connection without one for signed-out visitors).
import { createFileRoute } from "@tanstack/react-router";

import { InviteAccept, inviteQuery } from "~/features/auth/invite-accept";
import { StandalonePage } from "~/features/auth/standalone-page";

export const Route = createFileRoute("/invite/$token")({
  loader: async ({ context: { queryClient }, params }) => {
    await queryClient.ensureQueryData(inviteQuery(params.token));
  },
  head: () => ({ meta: [{ title: "Join Factory" }] }),
  component: InvitePage,
});

function InvitePage() {
  const { token } = Route.useParams();
  const { isAuthenticated } = Route.useRouteContext();
  return (
    <StandalonePage width="wide">
      <InviteAccept signedIn={isAuthenticated} token={token} />
    </StandalonePage>
  );
}
