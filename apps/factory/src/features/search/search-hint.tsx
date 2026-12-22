// A one-line reminder of the search language, under places where people type a search.

/** The search language: every word must match, and how to write a phrase, an exclusion or a prefix. */
export function SearchLanguageHint() {
  return (
    <p className="text-muted-foreground/80 text-xs">
      Every word must match. “exact phrase”, -leave out, prefix*
    </p>
  );
}
