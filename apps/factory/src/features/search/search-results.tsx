// Compact title and match context for a root in the quick switcher.
// After t3code@cba2f06 apps/web/src/components/CommandPaletteResults.tsx.
import { itemMeta } from "~/lib/item-label";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { MessagesSquareIcon, ListTodoIcon } from "lucide-react";

import { rootTitle } from "./root-target";
import { TaskStatusGlyph } from "~/components/task-status";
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
  className,
}: {
  result: SearchResult;
  query: string;
  className?: string;
}) {
  if (result.kind === "direct") return null;
  const title = rootTitle({ title: result.rootTitle, text: "", channel: result.channel });
  // Search excerpts are already plain text; preserve literal code such as <Widget>.
  const excerpt = result.excerpt;
  const showExcerpt =
    result.id !== result.root ||
    (excerpt !== title && highlightParts(excerpt, query).some((part) => part.match));
  const meta = itemMeta({ id: result.root, channel: result.channel, kind: result.kind });
  const Icon = result.kind === "task" ? ListTodoIcon : MessagesSquareIcon;
  return (
    <div className={cn("flex min-w-0 flex-1 items-center gap-2", className)}>
      {result.kind === "task" && result.status ? (
        <TaskStatusGlyph status={result.status} className="size-4" />
      ) : (
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <HighlightedText
          className={cn(
            "min-w-0 truncate text-sm font-medium text-foreground",
            showExcerpt ? "max-w-[55%] shrink-0" : "flex-1",
          )}
          text={title}
          query={query}
        />
        {showExcerpt && excerpt ? (
          <HighlightedText
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            text={excerpt}
            query={query}
          />
        ) : null}
      </div>
      <span
        className="w-28 shrink-0 truncate text-right text-xs text-muted-foreground tabular-nums"
        title={meta}
      >
        {meta}
      </span>
      <RelativeTime
        at={result.createdAt}
        className="shrink-0 text-xs text-muted-foreground tabular-nums max-sm:hidden"
      />
    </div>
  );
}
