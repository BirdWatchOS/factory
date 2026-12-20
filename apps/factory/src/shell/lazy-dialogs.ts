// The shell's dialogs, loaded on first use so the board layout stays small. Each load function
// can be called early (hovering Search or New task, Mod+K) to fetch the code before the click;
// import() caches the module, so the later render finds it ready.
import { lazy } from "react";

export const loadQuickSwitcher = () => import("./quick-switcher");
export const QuickSwitcher = lazy(() =>
  loadQuickSwitcher().then((module) => ({ default: module.QuickSwitcher })),
);

export const loadNewTaskDialog = () => import("~/features/tasks/new-task-dialog");
export const NewTaskDialog = lazy(() =>
  loadNewTaskDialog().then((module) => ({ default: module.NewTaskDialog })),
);

export const loadCreateChannelDialog = () => import("./create-channel-dialog");
export const CreateChannelDialog = lazy(() =>
  loadCreateChannelDialog().then((module) => ({ default: module.CreateChannelDialog })),
);

export const ShortcutsDialog = lazy(() =>
  import("./shortcuts-dialog").then((module) => ({ default: module.ShortcutsDialog })),
);

/** Browse channels and channel settings, opened from anywhere through their own store. */
export const ChannelDialogsHost = lazy(() =>
  import("~/features/channels/channel-dialogs").then((module) => ({
    default: module.ChannelDialogsHost,
  })),
);

/** The full-screen image viewer, opened from any image through its own store. */
export const MediaViewerHost = lazy(() =>
  import("~/features/files/media-viewer").then((module) => ({
    default: module.MediaViewerHost,
  })),
);
