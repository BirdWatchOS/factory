// An open conversation's own live channel (D152): its "changed" events keep the messages live,
// and its typing hints show "Maya is typing…". A change fetches only this conversation's queries
// and the lists of conversations (queries.ts refreshConversation), never the rest of the board
// page. The stream lets you listen only to conversations you are in (packages/backend/src/
// realtimeAccess.ts), and one refused channel would close the whole stream, so this listens only
// once the conversation has loaded for you.
import type { realtimeSchema } from "@birdwatch/factory-backend/realtime";
import {
  boardChannel,
  CHANGED_EVENT,
  HINT_EVENT,
} from "@birdwatch/factory-backend/realtime-channels";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRealtime } from "@upstash/realtime/client";
import { useEffect, useState } from "react";

import { tabOrigin } from "~/data/call";
import { q } from "~/data/queries";
import { useSession } from "~/lib/session";

import { refreshConversation } from "./queries";
import {
  dropPosted,
  newestByAuthor,
  TYPING_SHOWN_MS,
  typingNow,
  type TypingSeen,
} from "./typing-model";

const NO_REPLIES: Record<string, string> = {};

/**
 * Listens to the conversation `key` (hidden root `root`) while `enabled`, and returns who is
 * typing there now (their actors, without you). Someone's line goes as soon as their new message
 * shows.
 */
export function useDirectLive(key: string, root: string, me: string, enabled: boolean): string[] {
  const namespace = useSession().realtimeNamespace;
  const queryClient = useQueryClient();
  const [seen, setSeen] = useState<TypingSeen>({});
  const [now, setNow] = useState(() => Date.now());
  useRealtime<typeof realtimeSchema, typeof CHANGED_EVENT | typeof HINT_EVENT>({
    channels: [boardChannel(namespace, key)],
    events: [CHANGED_EVENT, HINT_EVENT],
    enabled,
    onData: (message) => {
      if (message.event === CHANGED_EVENT) {
        // This tab's own writes fetch everything once they are answered (data/writes.ts).
        if (message.data.origin !== null && message.data.origin === tabOrigin) return;
        refreshConversation(queryClient, key, true);
        return;
      }
      const hint = message.data;
      if (hint.kind !== "typing" || hint.board !== key || hint.by === me) return;
      const at = Date.now();
      setSeen((prev) => ({ ...prev, [hint.by]: at }));
      setNow(at);
    },
  });

  // The newest message of each person, from the thread the page shows (the same cache entry).
  const { data: newest = NO_REPLIES } = useQuery({
    ...q.thread(key, root),
    select: (thread) => (thread ? newestByAuthor(thread.replies) : NO_REPLIES),
  });
  const [newestBefore, setNewestBefore] = useState(newest);
  if (newestBefore !== newest) {
    setNewestBefore(newest);
    setSeen((prev) => dropPosted(prev, newestBefore, newest));
  }

  const typing = typingNow(seen, now);
  // Ticks while someone is shown typing, so the line goes away on time.
  const showing = typing.length > 0;
  useEffect(() => {
    if (!showing) return;
    const tick = setInterval(() => setNow(Date.now()), TYPING_SHOWN_MS / 3);
    return () => clearInterval(tick);
  }, [showing]);
  return typing;
}
