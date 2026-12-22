// Dropping files: the thread and task panels, the message editor, the New thread and New task
// dialogs, and the channel page's timeline each take a file drop. Targets nest (the message
// editor sits inside the thread panel); the innermost one under the pointer wins, and only its
// overlay shows. Dragging text or a link shows nothing. While a board page is open, a window
// guard cancels file drops everywhere else, so a stray drop never makes the tab leave the page.
// The drag handlers are the copied makeWorkspaceFileDropHandlers (enter, over and leave with
// relatedTarget containment) and splitTransferredFiles (folders set apart).
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (the drop target around the chat).
import {
  makeWorkspaceFileDropHandlers,
  splitTransferredFiles,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/workspaceFileDrop";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { type DragEvent, type ReactNode, useEffect, useId, useState } from "react";
import { create } from "zustand";

import { DropOverlay } from "./drop-overlay";
import type { Picked } from "./intake";

/** The drop target whose overlay shows: the innermost one under the pointer. */
export const useActiveDrop = create<{ active: string | null }>(() => ({ active: null }));

/** Turns a target's overlay on, or off when it is the one showing. */
export function setDropActive(id: string, active: boolean): void {
  const current = useActiveDrop.getState().active;
  if (active && current !== id) useActiveDrop.setState({ active: id });
  if (!active && current === id) useActiveDrop.setState({ active: null });
}

/** No overlay shows (the drag ended or left the window). */
export function clearDrop(): void {
  if (useActiveDrop.getState().active !== null) useActiveDrop.setState({ active: null });
}

/** The parts of a drag event the handlers read. */
export interface FileDragEvent {
  readonly dataTransfer: {
    readonly types: ReadonlyArray<string>;
    readonly files: Iterable<File>;
    readonly items?: Iterable<{
      readonly kind: string;
      readonly type?: string;
      getAsFile(): File | null;
      webkitGetAsEntry(): { readonly isDirectory: boolean } | null;
    }>;
    dropEffect: string;
  };
  readonly relatedTarget: EventTarget | null;
  readonly currentTarget: { contains(target: Node | null): boolean };
  preventDefault(): void;
  stopPropagation(): void;
}

/** Whether a drag carries files (not text or a link). */
export function isFileDrag(event: Pick<FileDragEvent, "dataTransfer">): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

/**
 * The drag handlers of target `id`. A file drag stops at the first target it meets, so an
 * outer target never sees a drag over an inner one: the innermost target wins.
 */
export function dropHandlers(id: string, onFiles: (picked: Picked) => void) {
  const copied = makeWorkspaceFileDropHandlers({
    setDragActive: (active) => setDropActive(id, active),
    addFiles: () => {},
    addFolders: () => {},
  });
  const stopFileDrag = (event: FileDragEvent) => {
    if (!isFileDrag(event)) return false;
    event.stopPropagation();
    return true;
  };
  return {
    onDragEnter(event: FileDragEvent) {
      copied.onDragEnter(event);
      stopFileDrag(event);
    },
    onDragOver(event: FileDragEvent) {
      copied.onDragOver(event);
      stopFileDrag(event);
    },
    onDragLeave(event: FileDragEvent) {
      copied.onDragLeave(event);
      stopFileDrag(event);
    },
    onDrop(event: FileDragEvent) {
      if (!stopFileDrag(event)) return;
      event.preventDefault();
      setDropActive(id, false);
      // One call with files and folders together, so a refusal shows once.
      const { files, folders } = splitTransferredFiles(event.dataTransfer);
      if (files.length > 0 || folders.length > 0) onFiles({ files, folders });
    },
  };
}

export interface FileDropProps {
  onDragEnter: (event: DragEvent<HTMLElement>) => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
}

/**
 * Makes an element a drop target: spread `dropProps` on it (it must be `relative`) and render
 * `overlay` inside it. Off when `enabled` is false (uploads not set up, or no right to post).
 */
export function useFileDrop({
  label,
  onFiles,
  enabled,
}: {
  label: string;
  onFiles: (picked: Picked) => void;
  enabled: boolean;
}): { dropProps: FileDropProps | Record<string, never>; overlay: ReactNode } {
  const id = useId();
  const take = useStableCallback(onFiles);
  const [handlers] = useState(() => dropHandlers(id, (picked) => take(picked)));
  const active = useActiveDrop((state) => state.active === id);
  useEffect(() => () => setDropActive(id, false), [id]);
  if (!enabled) return { dropProps: {}, overlay: null };
  return {
    dropProps: handlers as FileDropProps,
    overlay: active ? <DropOverlay label={label} /> : null,
  };
}

/**
 * Cancels file drops that land outside every target, so the browser never opens the file in
 * place of the board, and hides the overlay when a drag leaves the window or ends.
 */
export function useWindowFileDropGuard(): void {
  useEffect(() => {
    const guard = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer || !isFileDrag({ dataTransfer: event.dataTransfer })) return;
      event.preventDefault();
      if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
      else clearDrop();
    };
    const leave = (event: globalThis.DragEvent) => {
      if (event.relatedTarget === null) clearDrop();
    };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragend", clearDrop);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragend", clearDrop);
    };
  }, []);
}
