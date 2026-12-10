// The JSON files that the tests and the stub tools share. A file is written whole, to a new file
// that is then moved into place: a process that reads it meanwhile never gets half of it.
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  const fresh = `${file}.${process.pid}.new`;
  writeFileSync(fresh, JSON.stringify(value));
  renameSync(fresh, file);
}
