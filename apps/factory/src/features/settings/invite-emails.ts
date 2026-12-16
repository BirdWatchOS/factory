// Reads the addresses typed or pasted into Invite people: separated by commas, semicolons,
// spaces or new lines, or pasted from a sheet (tabs and new lines). Pure, so it is tested
// without a browser.

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Most invitations one send makes. */
export const MAX_INVITES = 50;

/** The addresses in the text, lowercased, each once, in the order they were written. */
export function parseEmails(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,;]+/)) {
    // Sheets and mail apps can wrap an address in quotes or angle brackets.
    const address = part.replace(/^["'<(]+|[)>'"]+$/g, "").toLowerCase();
    if (address) seen.add(address);
  }
  return [...seen];
}

/** True for something shaped like an email address, such as jane@example.com. */
export function isEmail(address: string): boolean {
  return EMAIL.test(address);
}

/** The problem with a list of addresses, or null when every one can be sent. */
export function emailsProblem(addresses: readonly string[]): string | null {
  if (addresses.length === 0) return "Enter an email address, such as jane@example.com.";
  const bad = addresses.filter((address) => !isEmail(address));
  if (bad.length === 1) return `“${bad[0]}” is not an email address.`;
  if (bad.length > 1) return `These are not email addresses: ${bad.join(", ")}.`;
  if (addresses.length > MAX_INVITES) {
    return `Invite at most ${MAX_INVITES} people at a time. This list has ${addresses.length}.`;
  }
  return null;
}
