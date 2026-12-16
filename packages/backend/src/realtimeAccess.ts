// Who may listen to which live update channels. The web app's stream at GET /api/realtime
// (apps/factory-new/src/app/api/realtime/route.ts) asks here before it opens. A channel's events
// say only that something changed, never what, and every read after one still goes through the
// server functions, which check access. So a signed-in person who is not disabled may listen to
// this deployment's people channel and to the channel of any board that exists.
import * as z from "zod";

import { sql } from "./db/sql";
import { type Identity, internalQuery, runQuery } from "./functions";
import { viewerPerson } from "./lib/caller";
import { realtimeNamespace } from "./realtime";
import { boardKeyOf, peopleChannel } from "./realtime-channels";

const answerV = z.enum(["ok", "unauthorized", "forbidden"]);

/** May the caller listen to every one of these channels? */
export const channelsAllowed = internalQuery({
  args: { channels: z.array(z.string()) },
  returns: answerV,
  handler: async (ctx, a): Promise<z.infer<typeof answerV>> => {
    if (!(await viewerPerson(ctx))) return "unauthorized";
    const namespace = realtimeNamespace();
    const people = peopleChannel(namespace);
    const keys = new Set<string>();
    for (const channel of a.channels) {
      if (channel === people) continue;
      // Board keys are stored lowercase, and boardChannel names a board by its key, so a
      // channel whose key is not exactly a board's key matches nothing below.
      const key = boardKeyOf(namespace, channel);
      if (!key) return "forbidden";
      keys.add(key);
    }
    if (keys.size === 0) return "ok";
    const wanted = [...keys];
    const found = await ctx.db.many<{ key: string }>(
      sql`select key from boards where key = any(${wanted}::text[])`,
    );
    return found.length === wanted.length ? "ok" : "forbidden";
  },
});

function refuse(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "cache-control": "no-store" } },
  );
}

/**
 * Answers a Response that refuses the stream (401 without a signed-in person who is not
 * disabled, 403 for a channel that is neither this deployment's people channel nor the channel
 * of a board that exists), or nothing to let it open.
 */
export async function authorizeRealtime(
  identity: Identity,
  channels: string[],
): Promise<Response | void> {
  const answer = await runQuery(channelsAllowed, { channels }, { identity });
  if (answer === "unauthorized") return refuse(401, "unauthorized", "Sign in first.");
  if (answer === "forbidden") {
    return refuse(403, "forbidden", "You cannot listen to these live updates.");
  }
}
