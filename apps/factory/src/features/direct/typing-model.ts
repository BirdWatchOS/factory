// "Maya is typing…" in a direct message conversation (D152): a typing hint is sent at most every
// few seconds while you type, and each one shows for a few seconds. No storage: a hint that is
// lost only means the line shows a moment late. A new message from someone ends their line at
// once. Tested in direct-model.test.ts.

/** How long one hint shows "is typing…". */
export const TYPING_SHOWN_MS = 6000;
/** The least time between two hints from one tab. */
export const TYPING_SEND_EVERY_MS = 3000;

/** When each person's latest typing hint came, by actor. */
export type TypingSeen = Readonly<Record<string, number>>;

/** Who is typing at `now`, oldest hint first. */
export function typingNow(seen: TypingSeen, now: number): string[] {
  return Object.entries(seen)
    .filter(([, at]) => now - at < TYPING_SHOWN_MS && now >= at)
    .toSorted((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([actor]) => actor);
}

/** Each author's newest message id among `replies`, by actor. */
export function newestByAuthor(
  replies: ReadonlyArray<{ id: string; author: { actor: string } }>,
): Record<string, string> {
  const newest: Record<string, string> = {};
  for (const reply of replies) {
    const before = newest[reply.author.actor];
    if (before === undefined || Number(reply.id) > Number(before)) {
      newest[reply.author.actor] = reply.id;
    }
  }
  return newest;
}

/**
 * The typing hints left once new messages came in: someone whose newest message changed from
 * `before` to `after` has sent what they were typing, so their line goes.
 */
export function dropPosted(
  seen: TypingSeen,
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
): TypingSeen {
  const posted = Object.keys(seen).filter(
    (actor) => after[actor] !== undefined && after[actor] !== before[actor],
  );
  if (posted.length === 0) return seen;
  return Object.fromEntries(Object.entries(seen).filter(([actor]) => !posted.includes(actor)));
}

/** "Maya is typing…", "Maya and Toan are typing…", "Several people are typing…", or "". */
export function typingText(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}

/** Whether a tab that last sent a hint at `last` sends one now. */
export function shouldSendTyping(last: number | null, now: number): boolean {
  return last === null || now - last >= TYPING_SEND_EVERY_MS;
}
