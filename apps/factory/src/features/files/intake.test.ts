import { describe, expect, it } from "vitest";

import { formatFileSize } from "./file-icons";
import {
  checkPicked,
  type Clipboard,
  heicToJpeg,
  htmlIsOnlyImages,
  type ImageCodec,
  refusalSize,
  renamePasted,
  screenshotName,
  takePastedFiles,
} from "./intake";

const MiB = 1024 * 1024;

/** A file of `size` bytes without allocating them. */
function fileOf(name: string, size: number, type = "application/octet-stream"): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function clipboard(
  files: File[],
  data: Record<string, string> = {},
  folders: File[] = [],
): Clipboard {
  const all = [...files, ...folders];
  return {
    files: all as unknown as FileList,
    getData: (format: string) => data[format] ?? "",
    items: all.map((file) => ({
      kind: "file",
      type: file.type,
      getAsFile: () => file,
      webkitGetAsEntry: () => ({ isDirectory: folders.includes(file) }),
    })) as unknown as DataTransferItemList,
  };
}

describe("checkPicked", () => {
  it("keeps files within the limits and refuses the rest with one line each", () => {
    const ok = fileOf("a.png", 10, "image/png");
    const big = fileOf("report.zip", 120 * MiB);
    const empty = fileOf("notes.txt", 0);
    const { accepted, refused } = checkPicked({ files: [ok, big, empty], folders: [] }, 0);
    expect(accepted).toEqual([ok]);
    expect(refused).toEqual([
      "report.zip is 120 MB. Files can be up to 100 MB.",
      "notes.txt is empty.",
    ]);
  });

  it("keeps the first 10 files of a message and refuses the 11th once", () => {
    const files = Array.from({ length: 12 }, (_, i) => fileOf(`f${i}.txt`, 5));
    const fresh = checkPicked({ files, folders: [] }, 0);
    expect(fresh.accepted).toEqual(files.slice(0, 10));
    expect(fresh.refused).toEqual(["A message can carry up to 10 files."]);
    // With 9 already on the message, one more fits.
    const nearlyFull = checkPicked({ files: files.slice(0, 2), folders: [] }, 9);
    expect(nearlyFull.accepted).toHaveLength(1);
    expect(nearlyFull.refused).toEqual(["A message can carry up to 10 files."]);
  });

  it("refuses folders", () => {
    const { accepted, refused } = checkPicked({ files: [], folders: [fileOf("photos", 0)] }, 0);
    expect(accepted).toEqual([]);
    expect(refused).toEqual(["Folders can't be uploaded. Zip the folder first."]);
  });

  it("shows one decimal, rounded up, near the limit", () => {
    expect(refusalSize(100 * MiB + 1)).toBe("100.1 MB");
    expect(refusalSize(100.4 * MiB)).toBe("100.4 MB");
    expect(refusalSize(120 * MiB)).toBe("120 MB");
    expect(checkPicked({ files: [fileOf("101m.bin", 101 * MiB)], folders: [] }, 0).refused).toEqual(
      ["101m.bin is 101.0 MB. Files can be up to 100 MB."],
    );
  });

  it("uses one unit rule for sizes and the limit: a file the limit takes never reads as more", () => {
    // 1 MB is 1,048,576 bytes everywhere, the limit included: 100 MB is 104,857,600 bytes.
    for (const size of [100 * MiB, 100 * MiB - 1, 99.6 * MiB]) {
      expect(checkPicked({ files: [fileOf("big.bin", size)], folders: [] }, 0).refused).toEqual([]);
      expect(formatFileSize(size)).toBe("100 MB");
    }
  });
});

describe("takePastedFiles", () => {
  const shot = fileOf("image.png", 10, "image/png");

  it("takes files when the clipboard has no text", () => {
    expect(takePastedFiles(clipboard([shot]))).toMatchObject({ files: [shot], folders: [] });
  });

  it("takes files when the text is only their names (a copy in Finder)", () => {
    const a = fileOf("a.pdf", 1);
    const b = fileOf("b.log", 1);
    expect(takePastedFiles(clipboard([a, b], { "text/plain": "b.log\na.pdf" }))?.files).toEqual([
      a,
      b,
    ]);
  });

  it("takes files when the HTML has nothing but images (a browser's Copy image)", () => {
    const picked = takePastedFiles(
      clipboard([shot], {
        "text/plain": "https://example.com/cat.png",
        "text/html": '<meta charset="utf-8"><img src="https://example.com/cat.png" alt="">',
      }),
    );
    expect(picked?.files).toEqual([shot]);
  });

  it("leaves text with pictures (part of a web page) to paste as text", () => {
    expect(
      takePastedFiles(
        clipboard([shot], {
          "text/plain": "Release notes and a chart",
          "text/html": "<p>Release notes</p><img src='x.png'><p>and a chart</p>",
        }),
      ),
    ).toBeNull();
    expect(takePastedFiles(clipboard([]))).toBeNull();
  });

  it("sets folders apart, so they are refused", () => {
    const folder = fileOf("photos", 0);
    expect(takePastedFiles(clipboard([], {}, [folder]))).toMatchObject({
      files: [],
      folders: [folder],
    });
  });

  it("reads image-only HTML", () => {
    expect(htmlIsOnlyImages("<img src=a><!-- x --> &nbsp;<br>")).toBe(true);
    expect(htmlIsOnlyImages("<b>hi</b><img src=a>")).toBe(false);
    expect(htmlIsOnlyImages("<p></p>")).toBe(false);
  });
});

describe("screenshot names", () => {
  const at = new Date(2026, 11, 20, 14, 32, 5);

  it("dates the browser's generic pasted-image name in local time", () => {
    expect(screenshotName("image.png", at)).toBe("Screenshot 2026-12-20 at 14.32.05.png");
    expect(screenshotName("IMAGE.JPG", at)).toBe("Screenshot 2026-12-20 at 14.32.05.jpg");
    expect(screenshotName("chart.png", at)).toBe("chart.png");
  });

  it("renames the file and keeps its bytes and type", async () => {
    const renamed = renamePasted(new File(["abc"], "image.png", { type: "image/png" }), at);
    expect(renamed.name).toBe("Screenshot 2026-12-20 at 14.32.05.png");
    expect(renamed.type).toBe("image/png");
    expect(await renamed.text()).toBe("abc");
  });
});

describe("heicToJpeg", () => {
  const heic = new File(["heic bytes"], "IMG_0001.HEIC", { type: "image/heic" });
  const decodes: ImageCodec = {
    decode: async () => ({ width: 4, height: 3 }),
    toJpeg: async (_image, width, height, quality) =>
      new Blob([`jpeg ${width}x${height} q${quality}`], { type: "image/jpeg" }),
  };

  it("turns a HEIC photo into a JPEG when the browser can decode it", async () => {
    const jpeg = await heicToJpeg(heic, decodes);
    expect(jpeg.name).toBe("IMG_0001.jpg");
    expect(jpeg.type).toBe("image/jpeg");
    expect(await jpeg.text()).toBe("jpeg 4x3 q0.9");
  });

  it("uploads the photo as it is when the browser can't", async () => {
    const fails: ImageCodec = { ...decodes, decode: async () => Promise.reject(new Error("no")) };
    expect(await heicToJpeg(heic, fails)).toBe(heic);
  });

  it("leaves other files alone", async () => {
    const png = new File(["png"], "a.png", { type: "image/png" });
    expect(await heicToJpeg(png, decodes)).toBe(png);
  });
});
