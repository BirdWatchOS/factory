// Editing a message's files (chat/composer/message-editor.tsx): what a save changes, and the
// question it asks before it takes files off the message, since a removed file is deleted for
// everyone. Pure, for tests.
import { middleTruncateAttachmentName } from "@birdwatch/factory-ui/src/vendor/t3code/components/composerInlineChip";

import type { FileView } from "./file-urls";

/** "a.png", "a.png and report.pdf", "a.png, b.png and report.pdf"; long names cut in the middle. */
function fileList(names: readonly string[]): string {
  const short = names.map((name) => middleTruncateAttachmentName(name, 40));
  if (short.length <= 1) return short[0] ?? "";
  return `${short.slice(0, -1).join(", ")} and ${short[short.length - 1]}`;
}

/**
 * The question Save asks when it would take files off the message:
 * "Remove report.pdf from this message?" with what happens to them. With two or more, the
 * description names them: "a.png and report.pdf will be deleted for everyone."
 */
export function removeFilesQuestion(dropped: readonly Pick<FileView, "name">[]): {
  title: string;
  description: string;
} {
  const one = dropped.length === 1;
  return {
    title: one
      ? `Remove ${dropped[0]!.name} from this message?`
      : `Remove ${dropped.length} files from this message?`,
    description: one
      ? "It will be deleted for everyone."
      : `${fileList(dropped.map((file) => file.name))} will be deleted for everyone.`,
  };
}

/** The files a save would take off the message, and whether its list changes at all. */
export function filesChange(
  before: readonly Pick<FileView, "id" | "name">[],
  after: readonly string[],
): { dropped: Pick<FileView, "id" | "name">[]; changed: boolean } {
  const kept = new Set(after);
  const dropped = before.filter((file) => !kept.has(file.id));
  const changed =
    before.length !== after.length || before.some((file, index) => file.id !== after[index]);
  return { dropped, changed };
}
