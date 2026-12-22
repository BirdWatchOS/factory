// A text file in a message (plain text, logs, code, JSON, CSV, Markdown, and names such as
// Dockerfile): a card with a header (icon, name, size, Open, Download) and a body with the file's
// first lines as a highlighted code block, through the app's Markdown component, whose lazily
// loaded highlighter does the work.
//
// The body's height is reserved from the stored line count (the lines in the first 64 KB, at most
// 12; 12 when unknown), so the card never grows when the lines arrive. The lines load only when
// the card nears the viewport: a fresh link from ?link=1, then the first 64 KB of the file from S3
// (a Range request), cut at the last whole line, at most 200 lines, cached by file ID (a file's
// bytes never change). It shows 12 lines; Expand shows up to 200, with a footer when the file is
// longer. Logs and plain text wrap long lines, so even a few lines can be taller than the body:
// the card measures that once they show, fades the bottom edge and offers Expand. Other files keep
// their lines whole: the body scrolls sideways when one is too wide, and is then a scroll region
// the keyboard can reach (Tab, then the arrow keys). If the lines
// can't be fetched, the reserved body says so and offers the download. Open goes to the file
// page's full text view (text-view.tsx), in a new tab.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { middleTruncateAttachmentName } from "@birdwatch/factory-ui/src/vendor/t3code/components/composerInlineChip";
import { useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, DownloadIcon, ExternalLinkIcon, LinkIcon } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";

import { CopyButton } from "~/components/copy-button";
import { MessageText } from "~/components/message-text";

import { FILE_ICONS, fileIconName, formatFileSize, languageFor, wrapsLines } from "./file-icons";
import { downloadUrl, fetchFileLink, type FileView, openUrl } from "./file-urls";
import { ATTACHMENT_GROUP, hoverActionLabels } from "./hover-actions";
import { RemoveFileButton } from "./remove-file";
import { useInView } from "./use-in-view";

/** The bytes a text card reads: the first 64 KB. */
export const HEAD_BYTES = 65_536;
/** Lines the card shows before Expand. */
export const SHOWN_LINES = 12;
/** Lines Expand shows at most. */
export const MAX_LINES = 200;
/** One line of the body, in px (leading-5), and the body's padding top and bottom. */
export const LINE_PX = 20;
export const BODY_PADDING_PX = 8;

/** The reserved height of a card's body, from the stored line count (12 when unknown). */
export function reservedLines(lines: number | null): number {
  if (lines === null || !Number.isFinite(lines)) return SHOWN_LINES;
  return Math.min(SHOWN_LINES, Math.max(1, Math.round(lines)));
}

export function reservedHeight(lines: number | null): number {
  return reservedLines(lines) * LINE_PX + 2 * BODY_PADDING_PX;
}

/** A code fence longer than any run of backticks in the text, so the text can't close it. */
export function fenceFor(text: string): string {
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

/** The lines as a fenced code block in `language` ("" for plain text). */
export function fenced(lines: readonly string[], language: string): string {
  const body = lines.join("\n");
  const fence = fenceFor(body);
  return `${fence}${language}\n${body}\n${fence}`;
}

export interface TextHead {
  lines: string[];
  /** The file has more than these lines. */
  more: boolean;
}

/**
 * The first lines of a file from its first bytes. When the file is longer than what was read,
 * the last line is cut off part way (and may end in half a character): it is dropped.
 */
export function headLines(text: string, complete: boolean): TextHead {
  let body = text.replace(/^\uFEFF/, "");
  if (!complete) {
    const end = body.lastIndexOf("\n");
    body = end >= 0 ? body.slice(0, end) : body;
  } else if (body.endsWith("\n")) {
    body = body.slice(0, -1);
  }
  const all = body.split(/\r?\n/);
  return { lines: all.slice(0, MAX_LINES), more: !complete || all.length > MAX_LINES };
}

/** Reads the first lines of a file: a fresh link, then a Range request to S3. */
async function loadHead(
  file: Pick<FileView, "id" | "size">,
  signal: AbortSignal,
): Promise<TextHead> {
  const link = await fetchFileLink(file.id, signal);
  const response = await fetch(link.url, {
    headers: { range: `bytes=0-${HEAD_BYTES - 1}` },
    signal,
  });
  if (!response.ok) throw new Error(`The file answered ${response.status}`);
  const text = await response.text();
  return headLines(text, file.size <= HEAD_BYTES);
}

/**
 * Whether a card keeps a footer row for Expand from the start, so it keeps its height when the
 * lines arrive: its file may have more than 12 lines, or it wraps long lines (which can overflow
 * the body with fewer).
 */
export function hasFooter(lines: number | null, wraps = false): boolean {
  return wraps || lines === null || lines >= SHOWN_LINES;
}

export interface BodyOverflow {
  /** The lines are taller than the body. */
  tall: boolean;
  /** A line is wider than the body, so the body scrolls sideways. */
  wide: boolean;
}

/**
 * Whether the body's content is taller or wider than the body, measured whenever either changes
 * size. Until it is measured, a card whose lines don't wrap counts as wide: its body is a scroll
 * region the keyboard can reach from the first paint, and stops being one once its lines fit.
 */
function useOverflows(
  body: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  active: boolean,
  wraps: boolean,
): BodyOverflow {
  const [overflow, setOverflow] = useState<BodyOverflow>({ tall: false, wide: !wraps });
  useEffect(() => {
    const outer = body.current;
    const inner = content.current;
    if (!active || !outer || !inner || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const tall = inner.scrollHeight > outer.clientHeight + 1;
      const wide = outer.scrollWidth > outer.clientWidth + 1;
      setOverflow((now) => (now.tall === tall && now.wide === wide ? now : { tall, wide }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    measure();
    return () => observer.disconnect();
  }, [body, content, active]);
  return overflow;
}

/**
 * Whether the card's body is a scroll region, which the keyboard must be able to reach: expanded
 * it scrolls up and down, and lines that don't wrap scroll it sideways when one is too wide.
 */
export function bodyScrolls(expanded: boolean, overflow: BodyOverflow): boolean {
  return expanded || overflow.wide;
}

/** The footer of an expanded card whose file is longer: "Showing the first 200 lines of 1.2 MB". */
export function moreText(shown: number, size: number): string {
  return `Showing the first ${shown} ${shown === 1 ? "line" : "lines"} of ${formatFileSize(size)}`;
}

export function TextAttachment({
  file,
  messageLink,
}: {
  file: FileView;
  messageLink?: (() => string) | undefined;
}) {
  const card = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const near = useInView(card, "400px");
  const [expanded, setExpanded] = useState(false);
  const head = useQuery({
    queryKey: ["file-head", file.id],
    queryFn: ({ signal }) => loadHead(file, signal),
    enabled: near,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: 1,
  });
  const Icon = FILE_ICONS[fileIconName(file)];
  const labels = hoverActionLabels(file.name);
  const wrap = wrapsLines(file);
  const lines = head.data?.lines ?? [];
  const shown = expanded ? lines : lines.slice(0, SHOWN_LINES);
  // Measured only while collapsed: expanded, the body scrolls on its own.
  const overflow = useOverflows(body, content, !expanded && head.data !== undefined, wrap);
  const overflows = overflow.tall;
  const scrolls = bodyScrolls(expanded, overflow);
  const canExpand = lines.length > SHOWN_LINES || overflows || expanded;
  const reserved = reservedHeight(file.lines);
  // The footer's row is there from the start whenever the file may be longer than 12 lines or
  // wraps, so the card keeps its height when the lines arrive.
  const footer = hasFooter(file.lines, wrap) || canExpand;

  return (
    <div
      className={cn(
        ATTACHMENT_GROUP,
        "flex w-full max-w-[640px] min-w-0 flex-col overflow-hidden rounded-lg border border-border/80 bg-card",
      )}
      data-attachment=""
      ref={card}
    >
      <div className="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-1.5">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <SharedTooltipTrigger
          label={file.name}
          render={<span className="min-w-0 truncate text-sm leading-5 font-medium" />}
        >
          {middleTruncateAttachmentName(file.name, 48)}
        </SharedTooltipTrigger>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatFileSize(file.size)}
        </span>
        <span className="ms-auto flex shrink-0 items-center gap-0.5">
          {messageLink ? (
            <span className="opacity-0 group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100 pointer-coarse:opacity-100">
              <CopyButton icon={LinkIcon} label={labels.copy} value={messageLink} />
            </span>
          ) : null}
          <SharedTooltipTrigger
            label="Open"
            render={
              <Button
                aria-label={labels.open}
                render={<a href={openUrl(file.id)} rel="noopener" target="_blank" />}
                size="icon-xs"
                variant="ghost-muted"
              />
            }
          >
            <ExternalLinkIcon aria-hidden="true" className="size-3" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label="Download"
            render={
              <Button
                aria-label={labels.download}
                render={<a download={file.name} href={downloadUrl(file.id)} />}
                size="icon-xs"
                variant="ghost-muted"
              />
            }
          >
            <DownloadIcon aria-hidden="true" className="size-3" />
          </SharedTooltipTrigger>
          <RemoveFileButton file={file} />
        </span>
      </div>
      <div className="relative">
        <div
          // The body itself scrolls (up and down expanded, sideways for lines that don't wrap),
          // never the code block inside it, so the keyboard can reach and scroll it.
          {...(scrolls
            ? { "aria-label": `Lines of ${file.name}`, role: "region", tabIndex: 0 }
            : {})}
          className={cn(
            "file-text-body",
            wrap ? "overflow-x-hidden" : "overflow-x-auto",
            expanded ? "max-h-[60vh] overflow-y-auto" : "overflow-y-hidden",
            scrolls &&
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          )}
          data-wrap={wrap ? "" : undefined}
          ref={body}
          style={expanded ? { minHeight: `${reserved}px` } : { height: `${reserved}px` }}
        >
          {head.isError ? (
            <div className="flex h-full items-center justify-center gap-2 px-3 text-xs text-muted-foreground">
              Preview unavailable.
              <a
                className="underline underline-offset-2"
                download={file.name}
                href={downloadUrl(file.id)}
              >
                Download
              </a>
            </div>
          ) : head.data ? (
            <div ref={content}>
              <MessageText text={fenced(shown, languageFor(file))} />
            </div>
          ) : null}
        </div>
        {/* Outside the body, so it stays put when the body scrolls sideways. */}
        {overflows && !expanded ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-card to-transparent"
            data-text-fade=""
          />
        ) : null}
      </div>
      {footer ? (
        <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 border-t border-border/60 px-2 py-1 text-xs text-muted-foreground">
          <Button
            aria-expanded={expanded}
            className={cn(!canExpand && "invisible")}
            disabled={!canExpand}
            onClick={() => setExpanded(!expanded)}
            size="xs"
            type="button"
            variant="ghost-muted"
          >
            <ChevronDownIcon
              aria-hidden="true"
              className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
            />
            {expanded ? "Collapse" : "Expand"}
          </Button>
          {expanded && head.data?.more ? (
            <span className="min-w-0">
              {moreText(lines.length, file.size)} ·{" "}
              <a
                className="underline underline-offset-2"
                href={openUrl(file.id)}
                rel="noopener"
                target="_blank"
              >
                Open
              </a>{" "}
              ·{" "}
              <a
                className="underline underline-offset-2"
                download={file.name}
                href={downloadUrl(file.id)}
              >
                Download
              </a>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
