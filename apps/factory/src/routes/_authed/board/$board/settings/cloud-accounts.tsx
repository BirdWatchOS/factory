// Cloud accounts: the Google Cloud projects code servers are made in (owners add and remove them).
import { createFileRoute } from "@tanstack/react-router";

import { q, throwRouteError } from "~/data/queries";
import { CloudAccountsSection } from "~/features/settings/cloud-accounts-section";
import { settingsQ } from "~/features/settings/queries";

export const Route = createFileRoute("/_authed/board/$board/settings/cloud-accounts")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await Promise.all([
        queryClient.ensureQueryData(q.me()),
        queryClient.ensureQueryData(settingsQ.cloudAccounts()),
      ]);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Cloud accounts · Settings · Factory" }] }),
  component: CloudAccountsSection,
});
