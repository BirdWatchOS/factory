// Finished files reach the saved draft from the upload queue, with no composer on screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FileView } from "~/features/files/file-urls";
import { createUploadQueue, type UploadDeps } from "~/features/files/upload-store";

import { isDraftTray, keepDraftFiles } from "./draft-files";
import { drafts } from "./drafts-store";

const THREAD = "main/t/7";

function view(id: string, name: string): FileView {
  return {
    id,
    name,
    type: "image/png",
    size: 6,
    width: 4,
    height: 3,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: null,
    placeholder: null,
    preview: "none",
    scan: "off",
  } as FileView;
}

/** A queue whose server and S3 answer at once. */
function setup() {
  let ids = 0;
  const deps: UploadDeps = {
    start: async (args) =>
      ({
        id: `att_${args.name}`,
        state: "pending",
        url: "https://files.test/upload",
        fields: {},
        expiresAt: Date.now() + 600_000,
      }) as never,
    post: async () => {},
    finish: async (id) => ({ file: view(id, id.slice(4)) }),
    discard: async () => {},
    prepare: async (file) => file,
    localUrl: () => null,
    revoke: () => {},
    readMedia: async () => ({}),
    remember: () => {},
    announce: () => {},
    newKey: () => `k${++ids}`,
    online: () => true,
  };
  const queue = createUploadQueue(deps);
  const stop = keepDraftFiles(queue);
  return { queue, stop };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const png = (name: string) => new File(["pixels"], name, { type: "image/png" });
const stored = (key: string) => drafts.get(key).attachments.map((file) => file.id);

describe("draft files", () => {
  let stop = () => {};
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 20, 12) });
  });
  afterEach(() => {
    stop();
    drafts.clearText(THREAD);
    vi.useRealTimers();
  });

  it("knows which trays have saved drafts", () => {
    expect(isDraftTray("main/t/7")).toBe(true);
    expect(isDraftTray("main/c/eng/web")).toBe(true);
    expect(isDraftTray("edit:main/7")).toBe(false);
    expect(isDraftTray('new-thread:["main","general"]')).toBe(false);
    expect(isDraftTray('new-task:["main"]')).toBe(false);
  });

  it("keeps a file that finishes while no composer is open, and drops it when removed", async () => {
    const t = setup();
    stop = t.stop;
    t.queue.attach(THREAD, "main", { files: [png("shot.png")], folders: [] });
    await flush();
    expect(t.queue.list(THREAD)[0]!.status).toBe("ready");
    expect(stored(THREAD)).toEqual(["att_shot.png"]);
    t.queue.remove(t.queue.list(THREAD)[0]!.localId);
    expect(stored(THREAD)).toEqual([]);
  });

  it("keeps files another tab put in the draft, and leaves a refused send's key alone", async () => {
    const t = setup();
    stop = t.stop;
    drafts.changeAttachments(THREAD, {
      add: [
        {
          id: "att_other",
          name: "other.png",
          type: "image/png",
          size: 6,
          width: null,
          height: null,
          readyAt: Date.now(),
        },
      ],
      remove: [],
    });
    drafts.restore(THREAD, { markdown: "hi", idempotencyKey: "key-1" }, true);
    // The draft's files come back as chips: nothing changes, the key stays.
    t.queue.restore(THREAD, "main", drafts.get(THREAD).attachments);
    expect(drafts.get(THREAD).idempotencyKey).toBe("key-1");
    // This tab pastes an image and removes it: the other tab's file stays.
    t.queue.attach(THREAD, "main", { files: [png("paste.png")], folders: [] });
    await flush();
    expect(stored(THREAD)).toEqual(["att_other", "att_paste.png"]);
    const pasted = t.queue.list(THREAD).find((item) => item.name === "paste.png")!;
    t.queue.remove(pasted.localId);
    expect(stored(THREAD)).toEqual(["att_other"]);
    // Trays without a saved draft write nothing.
    t.queue.attach("edit:main/7", "main", { files: [png("edit.png")], folders: [] });
    await flush();
    expect(drafts.get("edit:main/7").attachments).toEqual([]);
  });
});
