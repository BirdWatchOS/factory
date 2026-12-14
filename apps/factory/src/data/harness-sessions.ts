// The signed-in person's chat sessions for /chat (packages/backend/convex/harnessSessions.ts),
// read through TanStack Query like every board read (D72). Both stay live through Convex.
import { convexQuery } from "@convex-dev/react-query";
import type { FunctionReturnType } from "convex/server";

import { api } from "~/lib/api";

export const harnessSessionQueries = {
  /** The caller's chats, most recently used first, at most 100. */
  list: () => convexQuery(api.harnessSessions.list, {}),
  /** One chat, or null when it is missing or someone else's. */
  get: (sessionId: string) => convexQuery(api.harnessSessions.get, { sessionId }),
};

/** One chat session as the list and get queries return it. */
export type HarnessSession = FunctionReturnType<typeof api.harnessSessions.list>[number];
