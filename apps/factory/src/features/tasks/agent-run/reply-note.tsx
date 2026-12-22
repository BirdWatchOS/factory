// The line above a task's reply box when a reply mentions the agent but will not reach it
// (design 2.6): "Claude isn't running. Use Send to agent to start again." after a run that did not
// complete, or, after a completed run on someone else's machine, that only its sender can continue
// it there. A reply that mentions the agent of an open or completed run of your own reaches it.
import { useDraftsStore, draftKeyFor } from "~/features/chat/composer/drafts-store";
import { useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { actorName, type MessageView } from "~/lib/board";

import { replyNote } from "./run-model";

export function RunReplyNote({ root }: { root: MessageView }) {
  const me = useMe();
  const names = useActorNames();
  const draft = useDraftsStore(
    (state) => state.drafts[draftKeyFor({ board: root.board, root: root.id })]?.markdown ?? "",
  );
  const note = replyNote(
    root.task?.run,
    draft,
    me.principal,
    (actor) => names.get(actor) ?? actorName(actor),
  );
  if (!note) return null;
  return (
    <p className="px-1 pb-1 text-muted-foreground text-xs" role="status">
      {note}
    </p>
  );
}
