// Posts waiting sends (features/files/waiting-sends.ts) through their message box's post, so they
// go out with the same pending row, failed row and mention warnings as any send. The board shell
// mounts WaitingSendsHost once: each message box with a waiting send gets a sender, open or not,
// so a send keeps going when its thread closes. Cancel and Edit put a send's text and files back
// into its message box.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useEffect } from "react";

import {
  useWaitingComposers,
  type WaitingPost,
  type WaitingSends,
  waitingSends,
} from "~/features/files/waiting-sends";

import { drafts } from "./drafts-store";
import { flushComposerDraft, focusComposer } from "./focus-registry";
import { useSend } from "./send";

function BoxSender({ composer }: { composer: string }) {
  const first = waitingSends.list(composer)[0];
  const board = first?.target.board ?? "";
  const root = first?.target.root ?? "";
  const send = useSend({ board, root });
  const post = useStableCallback((input: WaitingPost) => send(input));
  useEffect(() => {
    if (board === "") return;
    return waitingSends.register(composer, post);
  }, [composer, board, post]);
  return null;
}

/** One sender per message box that has a waiting send. Renders nothing. */
export function WaitingSendsHost() {
  const composers = useWaitingComposers();
  return (
    <>
      {composers.map((composer) => (
        <BoxSender composer={composer} key={composer} />
      ))}
    </>
  );
}

/**
 * Cancel and Edit on a waiting send: its files go back to its message box's tray, where their
 * uploads keep going, and its text after what the box holds. Focus goes to the box.
 */
export function putBackWaitingSend(key: string, store: WaitingSends = waitingSends): void {
  const send = store.takeBack(key);
  if (!send) return;
  // The box may hold text typed in the last 300ms that is not saved yet: add after it.
  flushComposerDraft(send.composer);
  if (send.text.trim() !== "") {
    drafts.restore(send.composer, { markdown: send.text, idempotencyKey: null }, false);
  }
  focusComposer(send.composer);
}
