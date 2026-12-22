// The file rules the server and the web app share (lib/fileRules.ts) and the upload finish's type
// decision (lib/fileCheck.ts), without a database.
import { describe, expect, test } from "vitest";

import { decideType, isUtf8Text, textLines } from "./fileCheck";
import {
  ATTACHMENT_ID,
  cleanFileName,
  fileKind,
  formSeconds,
  keyFileName,
  newFileId,
  normalizeType,
} from "./fileRules";

const MiB = 1024 * 1024;

test("form lifetimes grow with the size, from 10 to at most 50 minutes", () => {
  expect(formSeconds(1024)).toBe(600);
  expect(formSeconds(23 * MiB)).toBe(600);
  expect(formSeconds(70 * MiB)).toBe(1792);
  expect(formSeconds(100 * MiB)).toBe(2560);
  expect(formSeconds(1000 * MiB)).toBe(3000);
});

test("file IDs are att_ and 16 base32 characters", () => {
  const ids = new Set(Array.from({ length: 100 }, () => newFileId()));
  expect(ids.size).toBe(100);
  for (const id of ids) expect(id).toMatch(ATTACHMENT_ID);
});

test("a stored key ends in the name, without the characters S3 advises against", () => {
  expect(keyFileName("e2e-final-b.pdf")).toBe("e2e-final-b.pdf");
  expect(keyFileName("Bericht über Ärger.pdf")).toBe("Bericht über Ärger.pdf");
  expect(keyFileName('a#b%c[1]{2}<x>|y~z^`q".pdf')).toBe("a-b-c-1--2--x--y-z--q-.pdf");
  // A name too long for the key keeps its extension.
  expect(keyFileName(cleanFileName(`${"é".repeat(250)}.pdf`))).toBe("file.pdf");
  expect(keyFileName("x".repeat(300))).toBe("file");
});

test("names keep the last path part, without control characters, at most 255 characters", () => {
  expect(cleanFileName("/home/maya/report.pdf")).toBe("report.pdf");
  expect(cleanFileName("C:\\Users\\maya\\report.pdf")).toBe("report.pdf");
  expect(cleanFileName("  tab\there.txt ")).toBe("tabhere.txt");
  expect(cleanFileName("")).toBe("file");
  expect(cleanFileName("dir/")).toBe("file");
  expect(cleanFileName("..")).toBe("file");
  // NFC: an e and a combining accent become one character.
  expect(cleanFileName("cafe\u0301.txt")).toBe("caf\u00e9.txt");
  const long = cleanFileName(`${"é".repeat(300)}.tar.gz`);
  expect(Array.from(long)).toHaveLength(255);
  expect(long.endsWith(".gz")).toBe(true);
  // Emoji are never cut in half.
  expect(Array.from(cleanFileName("😀".repeat(300)))).toHaveLength(255);
  // No bidirectional controls, so a name cannot hide its real extension, and no C1 controls.
  expect(cleanFileName("invoice\u202Efdp.exe")).toBe("invoicefdp.exe");
  expect(cleanFileName("a\u2066b\u2069\u200e\u200f\u061c\u202a\u0085c.txt")).toBe("abc.txt");
  // Right-to-left letters themselves stay.
  expect(cleanFileName("\u05e9\u05dc\u05d5\u05dd.pdf")).toBe("\u05e9\u05dc\u05d5\u05dd.pdf");
});

test("types are lower case, without parameters, with m4a audio as audio/mp4", () => {
  expect(normalizeType("Image/PNG")).toBe("image/png");
  expect(normalizeType("text/plain; charset=UTF-8")).toBe("text/plain");
  expect(normalizeType("audio/x-m4a")).toBe("audio/mp4");
  expect(normalizeType("")).toBe("application/octet-stream");
  expect(normalizeType("not a type")).toBe("application/octet-stream");
  expect(normalizeType(`a/${"b".repeat(200)}`)).toBe("application/octet-stream");
});

test("a file's kind comes from its type, and from its name only when the type is unknown", () => {
  expect(fileKind("image/png")).toBe("image");
  expect(fileKind("image/svg+xml")).toBe("other");
  expect(fileKind("video/quicktime")).toBe("video");
  expect(fileKind("audio/mp4")).toBe("audio");
  expect(fileKind("application/pdf")).toBe("pdf");
  expect(fileKind("application/json")).toBe("text");
  expect(fileKind("text/html")).toBe("other");
  expect(fileKind("", "Dockerfile")).toBe("text");
  expect(fileKind("", "main.ts")).toBe("text");
  expect(fileKind("application/octet-stream", "notes.txt")).toBe("other");
});

describe("the checked type", () => {
  const OCTET = "application/octet-stream";
  const cases: Array<[string, string, string, string | null, boolean, string]> = [
    // [what, declared, name, detected, text, checked]
    ["a PNG named .jpg", "image/jpeg", "a.jpg", "image/png", false, "image/png"],
    ["a fake PNG", "image/png", "a.png", null, false, OCTET],
    ["a PDF sent as an image", "image/png", "a.png", "application/pdf", false, OCTET],
    ["an unknown type that is a PDF", "", "a", "application/pdf", false, "application/pdf"],
    ["a QuickTime video", "video/quicktime", "a.mov", "video/quicktime", false, "video/quicktime"],
    ["m4a audio", "audio/x-m4a", "a.m4a", "audio/x-m4a", false, "audio/mp4"],
    ["an SVG", "image/svg+xml", "logo.svg", null, true, "image/svg+xml"],
    ["an HTML page", "text/html", "page.html", null, true, "text/html"],
    ["UTF-8 text", "text/plain", "notes.txt", null, true, "text/plain"],
    ["a Dockerfile with no type", "", "Dockerfile", null, true, "text/plain"],
    ["TypeScript the browser calls video", "video/mp2t", "main.ts", null, true, "text/plain"],
    ["a video named .ts", "video/mp2t", "clip.ts", null, false, OCTET],
    ["code with no type", "", "main.ts", null, true, "text/plain"],
    ["JSON", "application/json", "data.json", null, true, "application/json"],
    ["XML sent as text", "text/plain", "a.xml", "application/xml", true, "application/xml"],
    ["binary named .txt", "text/plain", "a.txt", null, false, OCTET],
    ["a PDF declared text", "text/plain", "a.txt", "application/pdf", false, OCTET],
    ["a zip", "application/zip", "a.zip", "application/zip", false, "application/zip"],
    ["anything else", "", "blob", null, false, OCTET],
  ];
  test.each(cases)("%s", (_what, declared, name, detected, isText, checked) => {
    expect(decideType({ declared, name, detected, isText })).toBe(checked);
  });
});

test("UTF-8 text has no NUL, and a character cut at the end of the bytes read is fine", () => {
  const e = new TextEncoder();
  expect(isUtf8Text(e.encode("héllo"), true)).toBe(true);
  expect(isUtf8Text(new Uint8Array([104, 0]), true)).toBe(false);
  const cut = e.encode("hé").slice(0, 2);
  expect(isUtf8Text(cut, true)).toBe(false);
  expect(isUtf8Text(cut, false)).toBe(true);
  expect(isUtf8Text(new Uint8Array([0xff, 0xfe]), false)).toBe(false);
});

test("a text file's first lines are counted, without a partial last line", () => {
  const e = new TextEncoder();
  expect(textLines(e.encode("a"), true)).toBe(1);
  expect(textLines(e.encode("a\nb"), true)).toBe(2);
  expect(textLines(e.encode("a\nb\n"), true)).toBe(2);
  expect(textLines(e.encode("a\nb\npartial"), false)).toBe(2);
  expect(textLines(e.encode("x\n".repeat(40)), true)).toBe(12);
});
