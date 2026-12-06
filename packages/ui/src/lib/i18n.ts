// English-only stand-in for `gt-react`, the translation library T3 Code uses.
// The vendored primitives import `useGT` and `T` from "gt-react"; the sync script points
// those imports here (see importMap in vendor/t3code/manifest.jsonc). Hatchery has no
// translations yet, so the source text is the output.
// When we add i18n, replace this module; the vendored files stay unchanged.
import type { ReactNode } from "react";

/** A named value in a message, as in gt`Step ${{ number: 2 }}`. */
type NamedValue = Readonly<Record<string, string | number | null | undefined>>;

export interface GT {
  /** gt`Close` or gt`${{ label }} saturation`. */
  (strings: TemplateStringsArray, ...values: NamedValue[]): string;
  /** gt({ context: "button, closes the dialog" })`Close`. The context helps translators only. */
  (options: { context: string }): GT;
}

function isTemplate(value: unknown): value is TemplateStringsArray {
  return Array.isArray(value) && "raw" in value;
}

function interpolate(strings: TemplateStringsArray, values: NamedValue[]): string {
  let out = strings[0] ?? "";
  values.forEach((named, i) => {
    const value = Object.values(named)[0];
    out += `${value ?? ""}${strings[i + 1] ?? ""}`;
  });
  return out;
}

const gt = ((first: TemplateStringsArray | { context: string }, ...values: NamedValue[]) =>
  isTemplate(first) ? interpolate(first, values) : gt) as GT;

/** Returns the message function. Stable across renders. */
export function useGT(): GT {
  return gt;
}

/** Marks text for translation. Renders its children unchanged. */
export function T({ children }: { children?: ReactNode }): ReactNode {
  return children;
}

/** Marks a message for extraction. Returns it unchanged. */
export function msg(message: string): string {
  return message;
}
