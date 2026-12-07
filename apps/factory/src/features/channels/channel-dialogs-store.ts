// Which channel popup is open: the channel settings popup (with its tab) or Browse channels.
// A tiny zustand store, so any part of the app (the sidebar, the channel header, the quick
// switcher, the Details panel, the Join bar) can open them without importing the dialogs.
// ChannelDialogsHost (channel-dialogs.tsx) renders what is here. A closed popup stays in the
// store until its closing animation ends, so it does not vanish mid-animation.
import { create } from "zustand";

/** The tabs of the channel settings popup. */
export type ChannelSettingsTab = "about" | "members" | "settings";

interface ChannelDialogsState {
  /** The channel whose settings popup is shown, or null. */
  settings: { path: string; tab: ChannelSettingsTab; open: boolean } | null;
  /** Browse channels, when shown. */
  browse: { open: boolean } | null;
}

export const useChannelDialogs = create<ChannelDialogsState>(() => ({
  settings: null,
  browse: null,
}));

/** Opens the channel settings popup for `path`, on `tab` (About by default). */
export function openChannelSettings(path: string, tab: ChannelSettingsTab = "about"): void {
  useChannelDialogs.setState((state) => ({
    settings: { path, tab, open: true },
    browse: state.browse ? { open: false } : null,
  }));
}

/** Switches the open settings popup to another tab. */
export function setChannelSettingsTab(tab: ChannelSettingsTab): void {
  useChannelDialogs.setState((state) =>
    state.settings ? { settings: { ...state.settings, tab } } : state,
  );
}

export function closeChannelSettings(): void {
  useChannelDialogs.setState((state) =>
    state.settings ? { settings: { ...state.settings, open: false } } : state,
  );
}

/** Opens Browse channels. */
export function openBrowseChannels(): void {
  useChannelDialogs.setState((state) => ({
    browse: { open: true },
    settings: state.settings ? { ...state.settings, open: false } : null,
  }));
}

export function closeBrowseChannels(): void {
  useChannelDialogs.setState((state) => (state.browse ? { browse: { open: false } } : state));
}

/** Called when a popup's closing animation ends: forget it, unless it was opened again. */
export function forgetClosedChannelDialogs(): void {
  useChannelDialogs.setState((state) => ({
    settings: state.settings?.open ? state.settings : null,
    browse: state.browse?.open ? state.browse : null,
  }));
}
