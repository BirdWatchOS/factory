// A message's text: our hardened Markdown (packages/ui markdown.tsx) with mention chips and #12
// links that open the thread in the panel, keeping the page you are on. Plain text skips the
// Markdown parser (PlainMarkdown); previews always do.
import {
  InlineMarkdown,
  isExternalMarkdownLink,
  Markdown,
  PlainMarkdown,
} from "@birdwatch/factory-ui/src/components/markdown";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";

import { decodeHtmlEntities } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { Fragment, type ReactNode } from "react";

import { actorParts, previewOf } from "~/lib/board";
import { Link } from "~/lib/router";
import { threadSearch } from "~/lib/navigation";
import { ActorName } from "~/components/actor-name";
import { useActorNames } from "~/features/chat/queries";

/**
 * The page's own origin, the only one images may load from. Messages render only in the browser
 * (app/(signed-in)/layout.tsx), so it is always the address bar's.
 */
export function appOrigin(): string {
  // Outside a browser (tests, prerendering) there is no address: "" allows no image.
  return globalThis.location?.origin ?? "";
}

/** "@toan" as a chip; mentions of the reader stand out. */
export function MentionChip({ actor, me }: { actor: string; me?: string | null }) {
  const mine = me != null && actor === me;
  return (
    <SharedTooltipTrigger
      label={<ActorName actor={actor} />}
      render={
        <span
          className={cn(
            "rounded px-1 font-medium [box-decoration-break:clone]",
            mine ? "bg-warning/20 text-foreground" : "bg-info/10 text-info-foreground",
          )}
          data-slot="mention"
        />
      }
    >
      @{actorParts(actor).name}
    </SharedTooltipTrigger>
  );
}

/** "#12": opens thread 12 in the panel and keeps the current page. `glyph` goes before it. */
export function ThreadLink({ number, glyph }: { number: number; glyph?: ReactNode }) {
  return (
    <Link search={threadSearch(number)} to=".">
      {glyph}#{number}
    </Link>
  );
}

export function MessageTitle({ text, me }: { text: string; me?: string | null }) {
  return (
    <InlineMarkdown
      renderMention={(actor) => <MentionChip actor={actor} me={me} />}
      renderThreadLink={(number) => `#${number}`}
    >
      {text}
    </InlineMarkdown>
  );
}

/** Channel descriptions use readable handles; message references use actor IDs. */
export function DescriptionText({ text, me }: { text: string; me?: string | null }) {
  const names = useActorNames();
  const actors = new Map(
    [...names.keys()]
      .filter((actor) => !actorParts(actor).via)
      .map((actor) => [actorParts(actor).name, actor]),
  );
  const mentions = text.replace(
    /(?<![\p{L}\p{N}_@/])@([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu,
    (mention, handle: string) => {
      const actor = actors.get(handle);
      return actor ? `@[${actor}]` : mention;
    },
  );
  return <MessageTitle text={mentions} me={me} />;
}

const MarkdownLexer = new MarkdownManager().instance.Lexer;
type InlineToken = ReturnType<typeof MarkdownLexer.lexInline>[number];

function inlineNodes(
  tokens: InlineToken[],
  origin: string,
  me?: string | null,
  references = true,
): ReactNode {
  let offset = 0;
  return tokens.map((token) => {
    const key = offset;
    offset += token.raw.length;
    const children =
      "tokens" in token && token.tokens
        ? inlineNodes(token.tokens, origin, me, references && token.type !== "link")
        : "text" in token
          ? decodeHtmlEntities(String(token.text))
          : token.raw;
    let node: ReactNode;
    switch (token.type) {
      case "strong":
        node = <strong>{children}</strong>;
        break;
      case "em":
        node = <em>{children}</em>;
        break;
      case "del":
        node = <del>{children}</del>;
        break;
      case "codespan":
        node = <code>{token.text}</code>;
        break;
      case "br":
        node = <br />;
        break;
      case "link": {
        let safe = false;
        const href = decodeHtmlEntities(token.href);
        try {
          safe = ["http:", "https:", "mailto:"].includes(new URL(href, origin).protocol);
        } catch {
          /* Invalid destinations render as text. */
        }
        node = safe ? (
          <a
            href={href}
            title={token.title ?? undefined}
            {...(isExternalMarkdownLink(href, origin)
              ? { target: "_blank", rel: "noopener noreferrer" }
              : {})}
          >
            {children}
          </a>
        ) : (
          children
        );
        break;
      }
      case "text":
      case "escape":
        node =
          references && typeof children === "string" ? (
            <InlineMarkdown
              renderMention={(actor) => <MentionChip actor={actor} me={me} />}
              renderThreadLink={(number) => <ThreadLink number={number} />}
            >
              {children}
            </InlineMarkdown>
          ) : (
            children
          );
        break;
      default:
        node = children;
    }
    return <Fragment key={key}>{node}</Fragment>;
  });
}

export function MessageText({
  text,
  me,
  preview = false,
  inline = false,
  inlineFiles,
  renderFileImage,
  renderThreadLink: renderLink,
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
  /**
   * A title: the first line of the full text as inline Markdown, without block wrappers or a
   * heading marker. Pass the whole text so reference links defined below the title resolve.
   */
  inline?: boolean;
  /**
   * A task description's own files (D153): their images render inline with renderFileImage;
   * every other image of the app's files stays a link.
   */
  inlineFiles?: ReadonlySet<string>;
  renderFileImage?: (id: string, alt: string) => ReactNode;
  /** Draws a #12 link (the task description adds the task's status glyph). */
  renderThreadLink?: (number: number) => ReactNode;
  className?: string;
}) {
  if (inline) {
    const lexer = new MarkdownLexer();
    lexer.lex(text);
    const title = (text.trimStart().split(/\r?\n/)[0] ?? "").replace(/^#{1,6}\s+/, "");
    return (
      <span className={cn("min-w-0", className)}>
        {inlineNodes(lexer.inlineTokens(title), appOrigin(), me)}
      </span>
    );
  }
  const renderMention = (actor: string) => <MentionChip actor={actor} me={me} />;
  const renderThreadLink = renderLink ?? ((number: number) => <ThreadLink number={number} />);
  // After t3code@cba2f06 apps/web/src/components/ChatMarkdown.tsx and index.css.
  const classes = cn(
    "min-w-0 text-sm leading-[21px] [&>:first-child]:mt-0! [&>:last-child]:mb-0!",
    className,
  );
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
      {...(inlineFiles && renderFileImage ? { inlineFiles, renderFileImage } : {})}
    >
      {text}
    </Markdown>
  );
}
