// Emoji names for reactions. A reaction is stored by its Unicode CLDR short name (thumbs_up,
// eyes, check_mark_button); a skin tone adds _tone1 … _tone5 (thumbs_up_tone3).
// Pure: no database imports, so the web app can use the same rules for optimistic reactions.
import emojiData from "unicode-emoji-json/data-by-emoji.json";

interface EmojiEntry {
  slug: string;
  skin_tone_support: boolean;
}

const EMOJI = emojiData as Record<string, EmojiEntry>;

/** name -> { glyph, tones }. The first glyph listed for a name wins. */
const BY_NAME = new Map<string, { glyph: string; tones: boolean }>();
for (const [glyph, entry] of Object.entries(EMOJI)) {
  if (!BY_NAME.has(entry.slug)) {
    BY_NAME.set(entry.slug, { glyph, tones: entry.skin_tone_support });
  }
}

/** The few aliases people type from Slack and GitHub. */
export const ALIASES: Readonly<Record<string, string>> = {
  "+1": "thumbs_up",
  "-1": "thumbs_down",
  thumbsup: "thumbs_up",
  thumbsdown: "thumbs_down",
  white_check_mark: "check_mark_button",
  heavy_check_mark: "check_mark",
  heart: "red_heart",
  tada: "party_popper",
  x: "cross_mark",
  pray: "folded_hands",
  joy: "face_with_tears_of_joy",
  smile: "grinning_face_with_smiling_eyes",
  raised_hands: "raising_hands",
  clap: "clapping_hands",
  wave: "waving_hand",
};

/** The five skin tone modifiers, U+1F3FB to U+1F3FF. */
const TONE_FIRST = 0x1f3fb;
const TONE_LAST = 0x1f3ff;
const VS16 = /\uFE0F/g;

function findGlyph(value: string): EmojiEntry | undefined {
  return EMOJI[value] ?? EMOJI[value.replace(VS16, "")] ?? EMOJI[`${value}\uFE0F`];
}

/** Splits skin tone modifiers out of an emoji: the base emoji and the first tone (1-5). */
function splitTone(value: string): { base: string; tone: number | null } {
  let tone: number | null = null;
  let base = "";
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    if (cp >= TONE_FIRST && cp <= TONE_LAST) {
      tone ??= cp - TONE_FIRST + 1;
      continue;
    }
    base += ch;
  }
  return { base, tone };
}

function withTone(name: string, tone: number | null, tones: boolean): string {
  return tone !== null && tones ? `${name}_tone${tone}` : name;
}

/**
 * The stored name for an emoji or a short name, or null when it is not an emoji we know.
 * Accepts "👍", "👍🏽", "thumbs_up", ":thumbs_up:", "+1", "thumbs_up_tone3" and Slack's
 * ":+1::skin-tone-4:" (Slack's skin-tone-2 … 6 are tone1 … tone5).
 */
export function emojiName(value: string): string | null {
  if (value.length === 0 || value.length > 120) return null;
  const direct = findGlyph(value);
  if (direct) return direct.slug;
  const { base, tone } = splitTone(value);
  if (tone !== null) {
    const entry = findGlyph(base);
    if (entry) return withTone(entry.slug, tone, entry.skin_tone_support);
  }

  let name =
    value.length > 2 && value.startsWith(":") && value.endsWith(":") ? value.slice(1, -1) : value;
  let named: number | null = null;
  const slack = /^(.+?)::skin-tone-([2-6])$/.exec(name);
  if (slack) {
    name = slack[1]!;
    named = Number(slack[2]) - 1;
  } else {
    const ours = /^(.+)_tone([1-5])$/.exec(name);
    if (ours && !BY_NAME.has(name)) {
      name = ours[1]!;
      named = Number(ours[2]);
    }
  }
  const slug = ALIASES[name] ?? name;
  const entry = BY_NAME.get(slug);
  if (!entry) return null;
  return withTone(slug, named, entry.tones);
}

/** The emoji for a stored name ("thumbs_up_tone3" -> "👍🏽"), or null for an unknown name. */
export function emojiGlyph(name: string): string | null {
  const exact = BY_NAME.get(name);
  if (exact) return exact.glyph;
  const toned = /^(.+)_tone([1-5])$/.exec(name);
  if (!toned) return null;
  const entry = BY_NAME.get(toned[1]!);
  if (!entry || !entry.tones) return null;
  const modifier = String.fromCodePoint(TONE_FIRST + Number(toned[2]) - 1);
  // The modifier follows the first code point: 👍 + 🏽, 🧑 + 🏽 + ZWJ + 💻.
  const [first, ...rest] = Array.from(entry.glyph.replace(VS16, ""));
  return `${first ?? ""}${modifier}${rest.join("")}`;
}

/** name -> emoji for every reaction on a message, for clients that show the glyph. */
export function reactionGlyphs(names: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const glyph = emojiGlyph(name);
    if (glyph) out[name] = glyph;
  }
  return out;
}
