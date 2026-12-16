// Copies the emoji picker's data (emojibase-data, English) into public/emojibase/en/, so the app
// serves it from its own origin at /emojibase/en/*.json and no public CDN is called at run time
// (D73, src/components/emoji-picker.tsx). Runs before each build (package.json).
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const source = dirname(require.resolve("emojibase-data/en/data.json"));
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "emojibase", "en");

mkdirSync(target, { recursive: true });
for (const name of ["data.json", "messages.json"])
  copyFileSync(join(source, name), join(target, name));
