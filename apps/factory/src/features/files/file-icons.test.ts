import { describe, expect, it } from "vitest";

import {
  attachmentKind,
  fileIconName,
  formatDuration,
  formatFileSize,
  languageFor,
  sizeAndType,
  typeLabel,
  wrapsLines,
} from "./file-icons";

const f = (name: string, type: string, preview: "ready" | "pending" | "none" = "none") => ({
  name,
  type,
  preview,
});

describe("attachmentKind", () => {
  it("shows images with a preview inline and the rest as cards", () => {
    expect(attachmentKind(f("a.png", "image/png", "ready"))).toBe("image");
    expect(attachmentKind(f("a.png", "image/png", "pending"))).toBe("image");
    expect(attachmentKind(f("scan.tiff", "image/tiff"))).toBe("other");
    expect(attachmentKind(f("photo.heic", "image/heic"))).toBe("other");
    expect(attachmentKind(f("huge.png", "image/png", "none"))).toBe("other");
  });

  it("knows video, audio, PDF, text and the files that always download", () => {
    expect(attachmentKind(f("clip.mov", "video/quicktime"))).toBe("video");
    expect(attachmentKind(f("tone.mp3", "audio/mpeg"))).toBe("audio");
    expect(attachmentKind(f("doc.pdf", "application/pdf"))).toBe("pdf");
    expect(attachmentKind(f("app.log", "text/plain"))).toBe("text");
    expect(attachmentKind(f("data.json", "application/json"))).toBe("text");
    expect(attachmentKind(f("Dockerfile", "application/octet-stream"))).toBe("text");
    expect(attachmentKind(f("main.rs", "application/octet-stream"))).toBe("text");
    expect(attachmentKind(f("logo.svg", "image/svg+xml"))).toBe("other");
    expect(attachmentKind(f("page.html", "text/html"))).toBe("other");
    expect(attachmentKind(f("archive.zip", "application/zip"))).toBe("other");
  });
});

describe("languageFor", () => {
  it("takes the language from the name, the extension or the type", () => {
    expect(languageFor(f("index.ts", "text/x-typescript"))).toBe("ts");
    expect(languageFor(f("app.log", "text/plain"))).toBe("log");
    expect(languageFor(f("README.md", "text/markdown"))).toBe("markdown");
    expect(languageFor(f("data.csv", "text/csv"))).toBe("csv");
    expect(languageFor(f("Dockerfile", "text/plain"))).toBe("dockerfile");
    expect(languageFor(f("Makefile", "text/plain"))).toBe("makefile");
    expect(languageFor(f("events", "application/json"))).toBe("json");
    expect(languageFor(f("notes.txt", "text/plain"))).toBe("");
    expect(languageFor(f("LICENSE", "text/plain"))).toBe("");
  });

  it("wraps logs and plain text, not code", () => {
    expect(wrapsLines({ name: "app.log" })).toBe(true);
    expect(wrapsLines({ name: "notes.txt" })).toBe(true);
    expect(wrapsLines({ name: "LICENSE" })).toBe(true);
    expect(wrapsLines({ name: "index.ts" })).toBe(false);
    expect(wrapsLines({ name: "Dockerfile" })).toBe(false);
  });
});

describe("icons and labels", () => {
  it("picks a card icon by kind and extension", () => {
    expect(fileIconName(f("archive.zip", "application/zip"))).toBe("archive");
    expect(fileIconName(f("doc.pdf", "application/pdf"))).toBe("document");
    expect(fileIconName(f("Dockerfile", "application/octet-stream"))).toBe("code");
    expect(fileIconName(f("data.csv", "text/csv"))).toBe("sheet");
    expect(fileIconName(f("blob.bin", "application/octet-stream"))).toBe("file");
  });

  it("names the type briefly", () => {
    expect(typeLabel(f("archive.zip", "application/zip"))).toBe("ZIP");
    expect(typeLabel(f("Dockerfile", "text/plain"))).toBe("Dockerfile");
    expect(typeLabel(f("noext", "application/octet-stream"))).toBe("File");
  });

  it("does not call a file a PNG when its bytes are not one", () => {
    expect(typeLabel(f("e2e-trust-html-as.png", "application/octet-stream"))).toBe("File");
    expect(typeLabel(f("report.pdf", "application/zip"))).toBe("File");
    expect(typeLabel(f("photo.png", "image/png"))).toBe("PNG");
    expect(typeLabel(f("photo.png", "image/jpeg"))).toBe("PNG");
    // The type is not known yet (a chip before the upload starts): trust the name.
    expect(typeLabel(f("photo.png", ""))).toBe("PNG");
    expect(sizeAndType({ ...f("archive.zip", "application/zip"), size: 4_299_161 })).toBe(
      "4.1 MB ZIP",
    );
  });

  it("formats sizes in the units of the limits", () => {
    expect(formatFileSize(1)).toBe("1 byte");
    expect(formatFileSize(512)).toBe("512 bytes");
    expect(formatFileSize(20_480)).toBe("20 KB");
    expect(formatFileSize(2_516_582)).toBe("2.4 MB");
    expect(formatFileSize(104_857_600)).toBe("100 MB");
    expect(formatFileSize(1_048_000)).toBe("1023 KB");
    expect(formatFileSize(1_048_500)).toBe("1 MB");
  });

  it("formats lengths", () => {
    expect(formatDuration(3_000)).toBe("0:03");
    expect(formatDuration(42_400)).toBe("0:42");
    expect(formatDuration(725_000)).toBe("12:05");
    expect(formatDuration(3_723_000)).toBe("1:02:03");
  });
});
