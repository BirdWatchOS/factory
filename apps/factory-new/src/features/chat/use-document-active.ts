// Whether the person is looking at this window: the tab is visible and the window has focus.
// Read marks move only then, so a channel left open in a background tab stays unread.
import {
  type DocumentActivity,
  getDocumentActivity,
  subscribeDocumentActivity,
} from "@birdwatch/factory-ui/src/vendor/t3code/lib/documentActivity";
import { useSyncExternalStore } from "react";

// The fallback treats the page as inactive. A constant keeps the snapshot stable.
const SERVER_ACTIVITY: DocumentActivity = { visible: false, focused: false };

export function useDocumentActive(): boolean {
  const activity = useSyncExternalStore(
    subscribeDocumentActivity,
    getDocumentActivity,
    () => SERVER_ACTIVITY,
  );
  return activity.visible && activity.focused;
}
