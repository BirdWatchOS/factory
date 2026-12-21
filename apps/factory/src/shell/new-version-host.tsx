// Tells an out-of-date tab (lib/new-version.ts) what a reload would lose on the signed-in pages,
// so it reloads on its own only when nothing is lost. Mounted once in
// app/(signed-in)/signed-in.tsx. A reload loses, and so waits for:
// - an upload chip that is not finished (uploading, waiting, offline or failed): finished files
//   stay in the message box's saved draft (features/chat/composer/drafts-store.ts);
// - a waiting send, and a refused send's "Not sent" row, which live in the tab's memory;
// - an open dialog, menu or popover;
// - typed text anywhere but a message box: a text field or text area that is not empty, or an
//   editor that is not a message box, such as a message being edited.
// Message boxes save their drafts just before the reload.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { flushAllComposerDrafts, isComposerElement } from "~/features/chat/composer/focus-registry";
import { uploads } from "~/features/files/upload-store";
import { waitingSends } from "~/features/files/waiting-sends";
import { hasUnsavedInput, newVersion } from "~/lib/new-version";

/** The send mutations' key prefix (features/chat/composer/send.ts, sendMutationKey). */
const SEND_KEY = ["post"];

function hasUnsavedWork(hasFailedSend: () => boolean): boolean {
  if (waitingSends.all().length > 0 || hasFailedSend()) return true;
  const lists = Object.values(uploads.getState().lists);
  if (lists.some((list) => list.some((item) => item.status !== "ready"))) return true;
  return hasUnsavedInput(document, isComposerElement);
}

export function NewVersionHost(): null {
  const queryClient = useQueryClient();
  useEffect(() => {
    const hasFailedSend = () =>
      queryClient.getMutationCache().findAll({ mutationKey: SEND_KEY, status: "error" }).length > 0;
    return newVersion.setGuards({
      busy: () => hasUnsavedWork(hasFailedSend),
      beforeReload: flushAllComposerDrafts,
    });
  }, [queryClient]);
  return null;
}
