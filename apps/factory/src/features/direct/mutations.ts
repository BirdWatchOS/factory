// The direct message writes (D152): Mute, Close and Mark unread change only your own row, and
// show at once in every loaded copy of your conversations. The typing hint skips the line of
// writes (data/call.ts callNow), so it never holds up a send or fetches the page again.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useRef } from "react";

import { callNow } from "~/data/call";
import type { OptimisticLocalStore } from "~/data/local-store";
import { useBoardMutation } from "~/data/mutations";
import { api } from "~/lib/api";

import type { DirectConversation } from "./direct-model";
import { shouldSendTyping } from "./typing-model";

/** Changes one conversation in every loaded copy of your conversations, and its info. */
function patchConversation(
  store: OptimisticLocalStore,
  key: string,
  patch: (conversation: DirectConversation) => DirectConversation,
) {
  for (const { args, value } of store.getAllQueries(api.direct.list)) {
    if (!value) continue;
    store.setQuery(api.direct.list, args, {
      ...value,
      conversations: value.conversations.map((c) => (c.key === key ? patch(c) : c)),
    });
  }
  const info = store.getQuery(api.direct.info, { key });
  if (info) store.setQuery(api.direct.info, { key }, patch(info));
}

/** Mute or unmute: mutate({ key, muted }). */
export function useMuteDirect() {
  return useBoardMutation(api.direct.mute, (store, a) =>
    patchConversation(store, a.key, (c) => ({ ...c, muted: a.muted })),
  );
}

/** Close: hides the conversation from your sidebar until a newer message. */
export function useCloseDirect() {
  return useBoardMutation(api.direct.close, (store, a) =>
    patchConversation(store, a.key, (c) => ({ ...c, closed: true })),
  );
}

/** Mark unread from a message on: mutate({ key, from }). */
export function useMarkDirectUnread() {
  return useBoardMutation(api.direct.markUnread, (store, a) =>
    patchConversation(store, a.key, (c) => ({
      ...c,
      unread: Math.max(c.unread, 1),
      closed: false,
    })),
  );
}

/** Starts a conversation, or opens the one these people already have. */
export function useStartDirect() {
  return useBoardMutation(api.direct.start);
}

/** Tells the others you are typing in `key`, at most every few seconds. */
export function useSendTyping(key: string | null): () => void {
  const last = useRef<number | null>(null);
  return useStableCallback(() => {
    if (key === null) return;
    const now = Date.now();
    if (!shouldSendTyping(last.current, now)) return;
    last.current = now;
    void callNow("mutation", api.direct.typing, { key }).catch(() => {});
  });
}
