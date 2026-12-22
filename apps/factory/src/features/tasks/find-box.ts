// The Find tasks box and the URL's q. The box shows what you type at once and writes it to the
// URL a little later (debounced), and the URL takes a moment more to show it. The box follows
// the URL only when the URL changes some other way: Back, or a filter cleared with the find text.
// A q this box wrote is never such a change, however late it arrives: the box keeps what you
// typed since.

/** What the find box holds, kept in state. */
export interface FindDraft {
  /** The text in the box, as typed (spaces kept). */
  text: string;
  /** The URL's q the box last agreed with. */
  seen: string | undefined;
  /** The q values the box wrote that the URL has not shown yet, oldest first. */
  sent: readonly (string | undefined)[];
}

/** The URL's q for a text: trimmed, and none when empty. */
export function findQuery(text: string): string | undefined {
  return text.trim() || undefined;
}

/** The box for a URL's q, with nothing written. */
export function findDraft(q: string | undefined): FindDraft {
  return { text: q ?? "", seen: q, sent: [] };
}

/** You typed: the box shows the text; the URL is written later. */
export function findTyped(draft: FindDraft, text: string): FindDraft {
  return draft.text === text ? draft : { ...draft, text };
}

/** The box wrote q to the URL. A write the URL already shows, with none waiting, changes nothing. */
export function findWrote(draft: FindDraft, q: string | undefined): FindDraft {
  if (draft.sent.length === 0 && q === draft.seen) return draft;
  return { ...draft, sent: [...draft.sent, q] };
}

/**
 * The URL's q is now `q`. One this box wrote is the URL catching up: the text stays, and that
 * write and the ones before it are done (the URL may skip some). Anything else is a change from
 * outside, and the box takes it. Returns the same draft when nothing changes.
 */
export function findFollow(draft: FindDraft, q: string | undefined): FindDraft {
  if (q === draft.seen) return draft;
  const index = draft.sent.indexOf(q);
  if (index >= 0) return { ...draft, seen: q, sent: draft.sent.slice(index + 1) };
  if (q === findQuery(draft.text)) return { ...draft, seen: q };
  return findDraft(q);
}
