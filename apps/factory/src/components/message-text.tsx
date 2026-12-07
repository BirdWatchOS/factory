// A message's text: our hardened Markdown (packages/ui markdown.tsx) with mention chips and #12
// links that open the thread in the panel, keeping the page you are on. Plain text skips the
// Markdown parser (PlainMarkdown); previews always do.
import { Markdown, PlainMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";

import { actorName, actorParts, previewOf } from "~/lib/board";

/**
 * The page's own origin, the only one images may load from. The server reads it from the request,
 * so the server HTML and the first browser render agree.
 */
export const appOrigin = createIsomorphicFn()
  .server(() => getRequestUrl({ xForwardedHost: true, xForwardedProto: true }).origin)
  .client(() => window.location.origin);

/** "@toan" as a chip; mentions of the reader stand out. */
export function MentionChip({ actor, me }: { actor: string; me?: string | null }) {
  const mine = me != null && actor === me;
  return (
    <SharedTooltipTrigger
      label={actorName(actor)}
      render={
        <span
          className={cn(
            "rounded px-1 font-medium [box-decoration-break:clone]",
            mine ? "bg-warning/20 text-warning-foreground" : "bg-info/10 text-info-foreground",
          )}
          data-slot="mention"
        />
      }
    >
      @{actorParts(actor).name}
    </SharedTooltipTrigger>
  );
}

/** "#12": opens thread 12 in the panel and keeps the current page. */
export function ThreadLink({ number }: { number: number }) {
  return (
    <Link search={(prev) => ({ ...prev, thread: number, message: undefined })} to=".">
      #{number}
    </Link>
  );
}

export function MessageText({
  text,
  me,
  preview = false,
  className,
}: {
  text: string;
  /** The reader's actor ID, so mentions of them stand out. */
  me?: string | null;
  /**
   * For clamped one-line previews (Activity and Inbox rows): Markdown syntax removed and lines
   * joined, with mention chips and #12 links kept. Never runs the Markdown parser.
   */
  preview?: boolean;
  className?: string;
}) {
  const renderMention = (actor: string) => <MentionChip actor={actor} me={me} />;
  const renderThreadLink = (number: number) => <ThreadLink number={number} />;
  const classes = cn("min-w-0 text-sm leading-relaxed", className);
  if (preview) {
    return (
      <PlainMarkdown
        className={classes}
        renderMention={renderMention}
        renderThreadLink={renderThreadLink}
      >
        {previewOf(text)}
      </PlainMarkdown>
    );
  }
  return (
    <Markdown
      className={classes}
      origin={appOrigin()}
      renderMention={renderMention}
      renderThreadLink={renderThreadLink}
    >
      {text}
    </Markdown>
  );
}
