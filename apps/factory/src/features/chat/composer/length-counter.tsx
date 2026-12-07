// The character count, shown from 9,000 characters; past 10,000 it turns red and sending stops.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { MAX_TEXT } from "./markdown";

const SHOW_FROM = 9_000;

const format = (n: number) => n.toLocaleString("en-US");

export function isTooLong(length: number): boolean {
  return length > MAX_TEXT;
}

/** The line under the editor when the text is too long, else null. */
export function lengthError(length: number): string | null {
  if (!isTooLong(length)) return null;
  return `Messages can be up to ${format(MAX_TEXT)} characters. Remove ${format(length - MAX_TEXT)}.`;
}

export function LengthCounter({ length }: { length: number }) {
  if (length < SHOW_FROM) return null;
  return (
    <span
      className={cn(
        "tabular-nums text-xs text-muted-foreground",
        isTooLong(length) && "text-destructive-foreground",
      )}
    >
      {format(length)} / {format(MAX_TEXT)}
    </span>
  );
}
