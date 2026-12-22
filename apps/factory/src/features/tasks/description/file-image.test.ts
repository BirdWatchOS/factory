// A file uploaded into the task panel's description shows as its image as soon as it goes in: the
// inserter lists it as added before it puts the image in the text, so the editor's check of the
// task's files already counts it. The upload queue is faked; the editor runs headless.
import { Editor, type JSONContent } from "@tiptap/core";
import type { DecorationSet } from "@tiptap/pm/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";
import type { UploadItem } from "~/features/files/upload-store";

import { descriptionExtensions } from "./extensions";
import { createFileInserter, descriptionTray, type FileInserter } from "./file-image";

type State = { lists: Record<string, Partial<UploadItem>[]>; notices: Record<string, string[]> };

const fake = vi.hoisted(() => ({
  state: { lists: {}, notices: {} } as State,
  listeners: new Set<(state: State) => void>(),
  next: 0,
}));

function setLists(lists: State["lists"]) {
  fake.state = { ...fake.state, lists };
  for (const listener of fake.listeners) listener(fake.state);
}

vi.mock("~/features/files/upload-store", () => ({
  uploads: {
    useUploadStore: {
      subscribe: (listener: (state: State) => void) => {
        fake.listeners.add(listener);
        return () => fake.listeners.delete(listener);
      },
    },
    getState: () => fake.state,
    list: (tray: string) => fake.state.lists[tray] ?? [],
    attach: (tray: string, _board: string, picked: { files: File[] }) =>
      setLists({
        ...fake.state.lists,
        [tray]: [
          ...(fake.state.lists[tray] ?? []),
          ...picked.files.map((file) => ({
            localId: `local-${(fake.next += 1)}`,
            name: file.name,
            type: file.type,
            status: "uploading" as const,
            fileId: null,
          })),
        ],
      }),
    dismissNotice: () => {},
    take: (tray: string) =>
      setLists({
        ...fake.state.lists,
        [tray]: (fake.state.lists[tray] ?? []).filter((item) => item.status !== "ready"),
      }),
    remove: () => {},
  },
}));

const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };
const FILE = "att_aaaaaaaaaaaaaaaa";
const open: Array<{ editor: Editor; inserter: FileInserter }> = [];

afterEach(() => {
  for (const { editor, inserter } of open.splice(0)) {
    inserter.destroy();
    editor.destroy();
  }
  fake.state = { lists: {}, notices: {} };
});

/** An editor wired as the task panel's, with `counts` deciding which added files are carried. */
function panelEditor(counts: (inserter: FileInserter | null, file: string) => boolean) {
  let inserter: FileInserter | null = null;
  const editor = new Editor({
    content: EMPTY_DOC,
    extensions: descriptionExtensions({
      placeholder: () => "",
      trigger: createTriggerStore(),
      carried: (file) => counts(inserter, file),
    }),
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  // A headless editor has no view on a page, so it reports itself destroyed: the inserter sees
  // it as live.
  const live = new Proxy(editor, {
    get: (target, key) => (key === "isDestroyed" ? false : Reflect.get(target, key, target)),
  });
  inserter = createFileInserter({
    editor: () => live,
    board: "main",
    id: "80",
    existing: () => [],
    onAdded: () => {},
  });
  open.push({ editor, inserter });
  return { editor, inserter };
}

/** Whether each image is drawn as an image (true) or as the file's name, read from the marks. */
function carriedMarks(editor: Editor): boolean[] {
  const plugin = editor.state.plugins.find((p) =>
    (p as unknown as { key: string }).key.startsWith("descriptionFileImages"),
  );
  const set = plugin?.getState(editor.state) as DecorationSet | undefined;
  return (set?.find() ?? []).map((decoration) => (decoration.spec as { carried: boolean }).carried);
}

/** Uploads a pasted picture and lets the fake queue finish it. */
function pasteAndFinish(inserter: FileInserter) {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  inserter.insert(
    { files: [new File(["x"], "image.png", { type: "image/png" })], folders: [] },
    { pasted: true },
  );
  const tray = descriptionTray("main", "80");
  setLists({
    ...fake.state.lists,
    [tray]: (fake.state.lists[tray] ?? []).map((item) => ({
      ...item,
      status: "ready" as const,
      fileId: FILE,
    })),
  });
}

describe("an image uploaded into the description", () => {
  it("is drawn as the image the moment it goes in", () => {
    const { editor, inserter } = panelEditor(
      (current, file) => current?.added().includes(file) ?? false,
    );
    pasteAndFinish(inserter);
    const image = editor.state.doc.firstChild?.firstChild;
    expect(image?.type.name).toBe("image");
    expect(image?.attrs.src).toBe(`/api/files/${FILE}`);
    expect(carriedMarks(editor)).toEqual([true]);
  });

  it("would be drawn as its name if only the task's files counted", () => {
    const { editor, inserter } = panelEditor(() => false);
    pasteAndFinish(inserter);
    expect(carriedMarks(editor)).toEqual([false]);
  });
});
