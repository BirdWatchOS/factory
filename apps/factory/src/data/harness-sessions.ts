// The signed-in person's chat sessions for /chat (packages/backend/src/harnessSessions.ts),
// read through TanStack Query like every board read (D72). Both stay live through live updates.
import { boardQuery } from "~/data/board-query";
import { api, type FunctionReturnType } from "~/lib/api";

export const harnessSessionQueries = {
  /** The caller's chats, most recently used first, at most 100. */
  list: () => boardQuery(api.harnessSessions.list, {}),
  /** One chat, or null when it is missing or someone else's. */
  get: (sessionId: string) => boardQuery(api.harnessSessions.get, { sessionId }),
};

/** One chat session as the list and get queries return it. */
export type HarnessSession = FunctionReturnType<typeof api.harnessSessions.list>[number];
