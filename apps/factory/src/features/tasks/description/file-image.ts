// Images and files in a task description (D153): a pasted, dropped or picked file goes through the
// board's upload queue (features/files/upload-store.ts) under the description's own tray. While
// it uploads, a placeholder sits where it will go. When it is ready, the placeholder becomes the
// image (![name](/api/files/<id>)) or a link ([name](/api/files/<id>)), and the file joins the
// task's files with the next save. A failed upload removes its placeholder and says why. A task
// carries up to 10 files (FILE_LIMITS.perMessage): files past that are refused before they upload.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { FILE_LIMITS } from "@birdwatch/factory-backend/lib/fileRules";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";

import type { Picked } from "~/features/files/intake";
import { type UploadItem, uploads } from "~/features/files/upload-store";

import { fileIdOfSrc } from "./extensions";

/** The upload tray of one description. */
export function descriptionTray(board: string, id: string): string {
  return `description:${board}:${id}`;
}

/** The Markdown node a finished file becomes: an image for pictures, else a link. */
export function fileContent(item: Pick<UploadItem, "name" | "type" | "fileId">) {
  // The stored address carries no session tag (file-urls.ts adds it when the image shows).
  const src = `/api/files/${item.fileId ?? ""}`;
  if (item.type.startsWith("image/")) {
    return { type: "image", attrs: { src, alt: item.name } };
  }
  return { type: "text", text: item.name, marks: [{ type: "link", attrs: { href: src } }] };
}

/** Where a placeholder is, or -1. */
function placeholderAt(doc: PMNode, localId: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at >= 0) return false;
    if (node.type.name === "descriptionUpload" && node.attrs.localId === localId) at = pos;
    return at < 0;
  });
  return at;
}

/** The IDs of the app's files that the text's images and links point at. */
export function filesInDoc(doc: PMNode): Set<string> {
  const out = new Set<string>();
  doc.descendants((node) => {
    const id = node.type.name === "image" ? fileIdOfSrc(node.attrs.src) : null;
    if (id) out.add(id);
    for (const mark of node.marks) {
      const href = mark.type.name === "link" ? fileIdOfSrc(mark.attrs.href) : null;
      if (href) out.add(href);
    }
  });
  return out;
}

export interface FileInserter {
  /** Uploads files and puts them at `at` (the cursor when absent). */
  insert: (picked: Picked, options?: { pasted?: boolean; at?: number }) => void;
  /** Whether any upload is still running. */
  busy: () => boolean;
  /** Files added since the last confirmed save. */
  added: () => readonly string[];
  /** A save carried these files. */
  saved: (files: readonly string[]) => void;
  /** The server refused the added files: they are not sent again (their text stays). */
  drop: () => void;
  destroy: () => void;
}

/**
 * Wires a description editor to the upload queue. `onAdded` runs when a file finishes, so the
 * saver can send it with the text.
 */
export function createFileInserter({
  editor,
  board,
  id,
  existing,
  onAdded,
  added: alreadyAdded = [],
  countShownOnly = false,
}: {
  editor: () => Editor | null;
  board: string;
  id: string;
  /** The task's files now. */
  existing: () => readonly string[];
  onAdded: () => void;
  /** Files added before this editor (a New task draft that came back). */
  added?: readonly string[];
  /**
   * Only the added files the text still shows count to the limit: the New task dialog sends only
   * those with the create, so a file deleted from its text frees its place.
   */
  countShownOnly?: boolean;
}): FileInserter {
  const tray = descriptionTray(board, id);
  const pending = new Map<string, true>();
  let added: string[] = [...alreadyAdded];

  const settle = (item: UploadItem) => {
    const ed = editor();
    if (item.status === "ready" && item.fileId) {
      pending.delete(item.localId);
      added = [...added, item.fileId];
      if (ed && !ed.isDestroyed) {
        const at = placeholderAt(ed.state.doc, item.localId);
        const content = fileContent(item);
        if (at >= 0)
          ed.chain()
            .insertContentAt({ from: at, to: at + 1 }, content)
            .run();
        else ed.chain().focus().insertContent(content).run();
      }
      onAdded();
      return true;
    }
    if (item.status === "failed") {
      pending.delete(item.localId);
      if (ed && !ed.isDestroyed) {
        const at = placeholderAt(ed.state.doc, item.localId);
        if (at >= 0)
          ed.chain()
            .deleteRange({ from: at, to: at + 1 })
            .run();
      }
      toastManager.add({
        type: "error",
        title: `${item.name} could not be uploaded`,
        description: item.error ?? "Try again.",
      });
      uploads.remove(item.localId);
      return true;
    }
    return false;
  };

  const unsubscribe = uploads.useUploadStore.subscribe((state) => {
    const list = state.lists[tray] ?? [];
    let took = false;
    for (const item of list) {
      if (!pending.has(item.localId)) continue;
      if (settle(item) && item.status === "ready") took = true;
    }
    // Ready files leave the tray without being discarded: the description carries them now.
    if (took) uploads.take(tray);
  });

  return {
    insert(picked, options = {}) {
      const ed = editor();
      if (!ed || ed.isDestroyed) return;
      // The task's files, those this editor added and those still uploading count to the limit.
      const shown = countShownOnly ? filesInDoc(ed.state.doc) : null;
      const counted = shown ? added.filter((file) => shown.has(file)) : added;
      const carried = new Set([...existing(), ...counted]).size + pending.size;
      const room = Math.max(0, FILE_LIMITS.perMessage - carried);
      if (picked.files.length > room) {
        toastManager.add({
          type: "error",
          title: `A task can carry up to ${FILE_LIMITS.perMessage} files.`,
          description:
            room === 0
              ? `Remove a file from the ${shown ? "description" : "task"} to add another.`
              : `Only the first ${room} were added.`,
        });
        picked = { ...picked, files: picked.files.slice(0, room) };
        if (picked.files.length === 0) return;
      }
      const before = new Set(uploads.list(tray).map((item) => item.localId));
      uploads.attach(tray, board, picked, { pasted: options.pasted ?? false });
      const notice = uploads.getState().notices[tray];
      if (notice && notice.length > 0) {
        toastManager.add({ type: "error", title: notice.join(" ") });
        uploads.dismissNotice(tray);
      }
      const fresh = uploads.list(tray).filter((item) => !before.has(item.localId));
      if (fresh.length === 0) return;
      const nodes = fresh.map((item) => ({
        type: "descriptionUpload",
        attrs: { localId: item.localId, name: item.name },
      }));
      for (const item of fresh) pending.set(item.localId, true);
      const chain = ed.chain().focus();
      if (options.at !== undefined) chain.insertContentAt(options.at, nodes);
      else chain.insertContent(nodes);
      chain.run();
    },
    busy: () => pending.size > 0,
    added: () => added,
    saved(files) {
      const sent = new Set(files);
      added = added.filter((file) => !sent.has(file));
    },
    drop() {
      added = [];
    },
    destroy() {
      unsubscribe();
      // Uploads still running keep going in the queue; their files stay unattached and the daily
      // clean-up removes them.
      for (const localId of pending.keys()) uploads.remove(localId);
      pending.clear();
    },
  };
}
