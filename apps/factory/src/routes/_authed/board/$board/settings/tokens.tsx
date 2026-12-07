// Personal tokens: what your coding agents use to work on the board as you.
import { createFileRoute } from "@tanstack/react-router";

import { q, throwRouteError } from "~/data/queries";
import { settingsQ } from "~/features/settings/queries";
import { TokensSection } from "~/features/settings/tokens-section";

export const Route = createFileRoute("/_authed/board/$board/settings/tokens")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await Promise.all([
        queryClient.ensureQueryData(q.me()),
        queryClient.ensureQueryData(settingsQ.tokens()),
      ]);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Personal tokens · Settings · Factory" }] }),
  component: () => <TokensSection kind="person" />,
});
