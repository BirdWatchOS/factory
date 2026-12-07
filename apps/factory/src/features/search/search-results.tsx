// A message search result as the quick switcher shows it: who wrote it, where and when, and the
// excerpt with the matched words marked.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { ActorName } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { RelativeTime } from "~/components/time";

import { highlightParts } from "./highlight";
import type { SearchResult } from "./queries";

/** Text with the query's words wrapped in <mark>. */
export function HighlightedText({
  text,
  query,
  className,
}: {
  text: string;
  query: string;
  className?: string;
}) {
  return (
    <span className={className}>
      {highlightParts(text, query).map((part) =>
        part.match ? (
          <mark className="rounded-sm bg-warning/30 px-0.5 text-foreground" key={part.start}>
            {part.text}
          </mark>
        ) : (
          <span key={part.start}>{part.text}</span>
        ),
      )}
    </span>
  );
}

export function SearchResultRow({
  result,
  query,
  authorName,
  className,
}: {
  result: SearchResult;
  query: string;
  /** The author's display name, when known (from mentionables). */
  authorName?: string | null;
  className?: string;
}) {
  const reply = result.id !== result.root;
  return (
    <div className={cn("flex min-w-0 flex-1 items-start gap-2.5", className)}>
      <Avatar actor={result.author.actor} className="mt-0.5" size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-1.5 text-xs">
          <ActorName
            actor={result.author.actor}
            className="min-w-0 shrink truncate font-medium text-foreground"
            name={authorName ?? null}
            showVia={false}
          />
          <span className="shrink-0 text-muted-foreground">#{result.channel}</span>
          {reply ? (
            <span className="min-w-0 truncate text-muted-foreground">
              · reply in #{result.root} {result.rootTitle}
            </span>
          ) : null}
          <RelativeTime
            at={result.createdAt}
            className="ms-auto shrink-0 text-muted-foreground"
            tooltip={false}
          />
        </div>
        <HighlightedText
          className="mt-0.5 line-clamp-2 text-foreground/90 text-sm"
          query={query}
          text={result.excerpt}
        />
      </div>
    </div>
  );
}
