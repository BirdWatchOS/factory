// The service-key access text: one line per channel, the channel first, then permissions.
//   * read post
//   eng/ read post label
// "*" is every channel, "eng" one channel, "eng/" the channel and everything under it.
export const PERMISSIONS = ["read", "post", "react", "label", "manage"] as const;
export type Permission = (typeof PERMISSIONS)[number];
export interface GrantEntry {
  channel: string;
  can: Permission[];
}

export const DEFAULT_GRANTS_TEXT = "* read post";

const SEGMENT = "[a-z0-9][a-z0-9_-]*";
const CHANNEL = new RegExp(`^(\\*|${SEGMENT}(/${SEGMENT}){0,7}/?)$`);

function isPermission(word: string): word is Permission {
  return (PERMISSIONS as readonly string[]).includes(word);
}

/** Parses the access text. Throws an Error naming the line for anything it cannot read. */
export function parseGrants(text: string): GrantEntry[] {
  const out: GrantEntry[] = [];
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    const words = line
      .trim()
      .split(/[\s,:]+/)
      .filter(Boolean);
    if (words.length === 0) continue;
    const where = lines.length > 1 ? `Line ${index + 1}: ` : "";
    const [channel, ...rest] = words as [string, ...string[]];
    if (channel.length > 200 || (channel !== "~tasks" && !CHANNEL.test(channel))) {
      throw new Error(
        `${where}"${channel}" is not a channel. Use * for every channel, a channel such as eng, or eng/ for it and its subchannels.`,
      );
    }
    const bad = rest.find((word) => !isPermission(word));
    if (bad !== undefined) {
      throw new Error(`${where}"${bad}" is not a permission. Use ${PERMISSIONS.join(", ")}.`);
    }
    if (rest.length === 0) throw new Error(`${where}give at least one permission for ${channel}.`);
    const can = PERMISSIONS.filter((p) => rest.includes(p));
    const existing = out.find((g) => g.channel === channel);
    if (existing) {
      existing.can = PERMISSIONS.filter((p) => existing.can.includes(p) || can.includes(p));
    } else {
      out.push({ channel, can });
    }
  }
  if (out.length === 0) throw new Error(`Give at least one line, such as: ${DEFAULT_GRANTS_TEXT}`);
  return out;
}

/** The text for stored grants, the reverse of parseGrants. */
export function formatGrants(
  grants: readonly { channel: string; can: readonly string[] }[],
): string {
  return grants.map((g) => `${g.channel} ${g.can.join(" ")}`).join("\n");
}

/** "every channel", "#eng" or "#eng and below". */
export function channelScopeText(channel: string): string {
  if (channel === "~tasks") return "Tasks";
  if (channel === "*") return "Every channel";
  return channel.endsWith("/") ? `#${channel.slice(0, -1)} and below` : `#${channel}`;
}
