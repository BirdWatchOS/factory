// Mounts the channel popups once for the board: the channel settings popup and Browse channels.
// Each is a separate chunk, loaded the first time it opens. The store keeps a closed popup
// until its closing animation ends.
import { lazy, Suspense } from "react";

import {
  closeBrowseChannels,
  closeChannelSettings,
  forgetClosedChannelDialogs,
  useChannelDialogs,
} from "./channel-dialogs-store";

const ChannelSettingsDialog = lazy(async () => ({
  default: (await import("./channel-settings-dialog")).ChannelSettingsDialog,
}));

const BrowseChannelsDialog = lazy(async () => ({
  default: (await import("./browse-channels-dialog")).BrowseChannelsDialog,
}));

export function ChannelDialogsHost({ board }: { board: string }) {
  const settings = useChannelDialogs((state) => state.settings);
  const browse = useChannelDialogs((state) => state.browse);
  const onClosed = (open: boolean) => {
    if (!open) forgetClosedChannelDialogs();
  };
  return (
    <>
      {settings ? (
        <Suspense fallback={null}>
          <ChannelSettingsDialog
            board={board}
            onOpenChange={(open) => {
              if (!open) closeChannelSettings();
            }}
            onOpenChangeComplete={onClosed}
            open={settings.open}
            path={settings.path}
            tab={settings.tab}
          />
        </Suspense>
      ) : null}
      {browse ? (
        <Suspense fallback={null}>
          <BrowseChannelsDialog
            board={board}
            onOpenChange={(open) => {
              if (!open) closeBrowseChannels();
            }}
            onOpenChangeComplete={onClosed}
            open={browse.open}
          />
        </Suspense>
      ) : null}
    </>
  );
}
