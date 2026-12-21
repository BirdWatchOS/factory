// Who may listen to which live update channels. The web app's stream at GET /api/realtime
// (apps/factory/src/app/api/realtime/route.ts) asks here before it opens. A channel's events
// say only that something changed, never what, and every read after one still goes through the
// server functions, which check access. So a signed-in person who is not disabled may listen to
// this deployment's people channel, their own person channel, and the channel of any working
// board that exists. A direct message conversation's channel is for its members only, so other
// people's tabs learn nothing, not even that something changed (D152).
import * as z from "zod";

import { sql } from "./db/sql";
import { type Identity, internalQuery, runQuery } from "./functions";
import { viewerPerson } from "./lib/caller";
import { realtimeNamespace } from "./realtime";
import { boardKeyOf, peopleChannel, personHandleOf } from "./realtime-channels";

const answerV = z.enum(["ok", "unauthorized", "forbidden"]);

/** May the caller listen to every one of these channels? */
export const channelsAllowed = internalQuery({
  args: { channels: z.array(z.string()) },
  returns: answerV,
  handler: async (ctx, a): Promise<z.infer<typeof answerV>> => {
    const person = await viewerPerson(ctx);
    if (!person) return "unauthorized";
    const namespace = realtimeNamespace();
    const people = peopleChannel(namespace);
    const keys = new Set<string>();
    for (const channel of a.channels) {
      if (channel === people) continue;
      const handle = personHandleOf(namespace, channel);
      if (handle !== null) {
        if (handle !== person.handle) return "forbidden";
        continue;
      }
      // Board keys are stored lowercase, and boardChannel names a board by its key, so a
      // channel whose key is not exactly a board's key matches nothing below.
      const key = boardKeyOf(namespace, channel);
      if (!key) return "forbidden";
      keys.add(key);
    }
    if (keys.size === 0) return "ok";
    const wanted = [...keys];
    const found = await ctx.db.many<{ key: string }>(
      sql`select b.key from boards b
          where b.key = any(${wanted}::text[])
            and (b.kind = 'board' or exists (
              select 1 from direct_members dm
              where dm.board_id = b.id and dm.principal = ${`user:${person.handle}`}))`,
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
 * disabled, 403 for a channel that is not this deployment's people channel, the person's own
 * channel, a working board that exists or a conversation they are in), or nothing to let it open.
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
