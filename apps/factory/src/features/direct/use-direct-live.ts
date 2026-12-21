// An open conversation's own live channel (D152): its "changed" events keep the messages live,
// and its typing hints show "Maya is typing…". The stream lets you listen only to conversations
// you are in (packages/backend/src/realtimeAccess.ts), and one refused channel would close the
// whole stream, so this listens only once the conversation has loaded for you.
import type { realtimeSchema } from "@birdwatch/factory-backend/realtime";
import {
  boardChannel,
  CHANGED_EVENT,
  HINT_EVENT,
} from "@birdwatch/factory-backend/realtime-channels";
import { useRealtime } from "@upstash/realtime/client";
import { useEffect, useState } from "react";

import { useRefreshOnChange } from "~/data/live-updates";
import { useSession } from "~/lib/session";

import { TYPING_SHOWN_MS, typingNow, type TypingSeen } from "./typing-model";

/**
 * Listens to the conversation `key` while `enabled`, and returns who is typing there now (their
 * actors, without you).
 */
export function useDirectLive(key: string, me: string, enabled: boolean): string[] {
  const namespace = useSession().realtimeNamespace;
  const refresh = useRefreshOnChange();
  const [seen, setSeen] = useState<TypingSeen>({});
  const [now, setNow] = useState(() => Date.now());
  useRealtime<typeof realtimeSchema, typeof CHANGED_EVENT | typeof HINT_EVENT>({
    channels: [boardChannel(namespace, key)],
    events: [CHANGED_EVENT, HINT_EVENT],
    enabled,
    onData: (message) => {
      if (message.event === CHANGED_EVENT) {
        refresh(message.data.origin);
        return;
      }
      const hint = message.data;
      if (hint.kind !== "typing" || hint.board !== key || hint.by === me) return;
      const at = Date.now();
      setSeen((prev) => ({ ...prev, [hint.by]: at }));
      setNow(at);
    },
  });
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
