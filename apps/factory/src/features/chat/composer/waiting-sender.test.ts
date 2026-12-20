import { describe, expect, it, vi } from "vitest";

import { uploads } from "~/features/files/upload-store";
import { sendTray, waitingSends } from "~/features/files/waiting-sends";

import { rememberLocalFile } from "~/features/files/local-previews";

import { drafts } from "./drafts-store";
import { readyFile } from "./failed-sends";
import { putBackWaitingSend } from "./waiting-sender";

vi.mock("~/data/queries", () => ({ q: {}, useMe: () => ({ actor: "user:maya" }) }));

const BOX = "main/t/7";

describe("putting a waiting send back", () => {
  it("puts its text after what the box holds, and its files back in the tray", () => {
    uploads.restore(BOX, "main", [{ id: "att_1", name: "shot.png", type: "image/png", size: 10 }]);
    waitingSends.add({
      key: "m1",
      composer: BOX,
      target: { board: "main", channel: "eng", root: "7", task: false },
      title: "Fix the login bug",
      text: "See the screenshot",
    });
    expect(uploads.list(BOX)).toEqual([]);
    drafts.saveText(BOX, "Typed since");
    putBackWaitingSend("m1");
    expect(waitingSends.list(BOX)).toEqual([]);
    expect(uploads.list(sendTray("m1"))).toEqual([]);
    expect(uploads.list(BOX).map((item) => item.fileId)).toEqual(["att_1"]);
    expect(drafts.get(BOX).markdown).toBe("Typed since\n\nSee the screenshot");
  });
});

describe("a refused send's files", () => {
  it("go back to the tray as ready chips with what this tab knows of them", () => {
    rememberLocalFile("att_9", {
      name: "log.txt",
      view: {
        id: "att_9",
        name: "log.txt",
        type: "text/plain",
        size: 20,
        width: null,
        height: null,
        durationMs: null,
        animated: false,
        hasAlpha: false,
        lines: 2,
        placeholder: null,
        preview: "none",
        scan: "off",
      },
    });
    expect(readyFile("att_9")).toMatchObject({ id: "att_9", name: "log.txt", size: 20 });
    expect(readyFile("att_unknown")).toMatchObject({ id: "att_unknown", name: "File", size: 0 });
  });
});
