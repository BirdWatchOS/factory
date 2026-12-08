// A title is one line with no control characters (the server's check.title in
// packages/backend/convex/lib/validate.ts). Inputs clean pasted text as it arrives, so a title
// that looks fine never fails on save.

/** Line and paragraph breaks and tabs become spaces; other control characters are dropped. */
export function oneLineTitle(value: string): string {
  return value
    .replace(/\r\n|[\r\n\t\u{2028}\u{2029}]/gu, " ")
    .replace(/[\u{0}-\u{1f}\u{7f}-\u{9f}]/gu, "");
}
