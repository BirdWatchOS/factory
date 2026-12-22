// The delete confirmation's title, which names the files that go with the message:
// "Delete message #12 by Maya and its 3 files?", "Delete message #12 and report.pdf?".

export function deleteMessageTitle(input: {
  id: string;
  /** The author's name, when it is someone else's message. */
  author: string | null;
  files: readonly { name: string }[];
}): string {
  const { id, author, files } = input;
  const what = author ? `message #${id} by ${author}` : `message #${id}`;
  const also =
    files.length === 0
      ? ""
      : files.length === 1
        ? ` and ${files[0]!.name}`
        : ` and its ${files.length} files`;
  return `Delete ${what}${also}?`;
}
