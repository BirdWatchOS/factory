// The file page's full text view: a text file (logs, code, JSON, CSV, Markdown, names such as
// Dockerfile) read in full, up to its first 5 MB, with line numbers, a Wrap switch (on at first for
// logs and plain text, off for code) and Copy (the whole text it loaded). Files up to 64 KB in a
// language the highlighter knows are highlighted through the same lazily loaded highlighter the
// Markdown code blocks use; larger files show as plain monospace, because the highlighter runs on
// the main thread and a larger file would hold up the page for seconds.
//
// The lines sit in blocks of 200. Only the blocks near the screen hold their lines; every other
// block is an empty box of the same height (200 lines of 20 px, or the height it last had with
// Wrap on), so a 5 MB log of 100,000 lines keeps a few hundred rows in the page. Wrap is one data
// attribute on the scroller, read by the rows through CSS, so switching it renders no row again.
// Lines not in the page are not found by the browser's Find; Copy copies them all. A file over
// 5 MB shows its first 5 MB, cut at the last whole line, with a note and Download.
//
// The bytes come from a fresh S3 link (?link=1), as the text cards in messages read theirs, and
// are kept by file ID for the session (a file's bytes never change).
import { lazyCodeHighlighter } from "@birdwatch/factory-ui/src/components/markdown-code";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useQuery } from "@tanstack/react-query";
import { WrapTextIcon } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { CopyButton } from "~/components/copy-button";

import { formatFileSize, languageFor, wrapsLines } from "./file-icons";
import { downloadUrl, fetchFileLink, type FileView } from "./file-urls";

/** The most the view reads: the first 5 MB. */
export const FULL_TEXT_BYTES = 5 * 1024 * 1024;
/** Files up to this size are highlighted (as much as a text card reads); larger ones are plain. */
export const HIGHLIGHT_BYTES = 64 * 1024;
/** Lines per block; a block holds its lines only near the screen. */
export const BLOCK_LINES = 200;
/** One line's height in px (leading-5), the height of an empty block's lines without Wrap. */
const LINE_PX = 20;
/** How far past the visible part of the scroller a block holds its lines. */
const NEAR_MARGIN = "1500px 0px";

/**
 * The lines of the text the view read. When the file is longer than what was read, the last line
 * is cut off part way (and may end in half a character): it is dropped. A last newline ends the
 * last line rather than starting an empty one.
 */
export function fullTextLines(text: string, complete: boolean): string[] {
  let body = text.replace(/^\uFEFF/, "");
  if (!complete) {
    const end = body.lastIndexOf("\n");
    if (end >= 0) body = body.slice(0, end);
  } else if (body.endsWith("\n")) {
    body = body.slice(0, -1);
  }
  return body.split(/\r?\n/);
}

/** Whether the view reads the whole file, or only its first 5 MB. */
export function readsWholeFile(size: number): boolean {
  return size <= FULL_TEXT_BYTES;
}

/** The note over a file the view shows only part of, or null when it shows all of it. */
export function cutNote(size: number): string | null {
  if (readsWholeFile(size)) return null;
  return `Showing the first ${formatFileSize(FULL_TEXT_BYTES)} of ${formatFileSize(size)}.`;
}

/** Whether lines wrap when the view opens: logs and plain text do, code does not. */
export function wrapsByDefault(file: Pick<FileView, "name">): boolean {
  return wrapsLines(file);
}

/** The highlighter language for the view, or "" for plain monospace (unknown, or over 64 KB). */
export function viewLanguage(file: Pick<FileView, "name" | "type" | "size">): string {
  return file.size <= HIGHLIGHT_BYTES ? languageFor(file) : "";
}

/** The blocks of lines: [start, end) indexes, BLOCK_LINES each, the last one shorter. */
export function lineBlocks(count: number, size = BLOCK_LINES): [number, number][] {
  const blocks: [number, number][] = [];
  for (let start = 0; start < count; start += size) {
    blocks.push([start, Math.min(count, start + size)]);
  }
  return blocks;
}

/**
 * The widest line's columns, a tab counted as 8 (the browser's tab size): without Wrap the text
 * is at least this wide, so the scroller's width doesn't change as blocks fill in.
 */
export function widestLine(lines: readonly string[]): number {
  let widest = 0;
  for (const line of lines) {
    let columns = line.length;
    if (line.includes("\t")) columns += 7 * (line.split("\t").length - 1);
    if (columns > widest) widest = columns;
  }
  return widest;
}

/** "1 line", "1,204 lines". */
export function lineCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "line" : "lines"}`;
}

export interface FullText {
  lines: string[];
  /** The whole text, as Copy copies it. */
  text: string;
  /** The widest line's columns (widestLine). */
  widest: number;
}

/** Reads the file's text: a fresh link, then the file (its first 5 MB by range when larger). */
async function loadFullText(
  file: Pick<FileView, "id" | "size">,
  signal: AbortSignal,
): Promise<FullText> {
  const link = await fetchFileLink(file.id, signal);
  const whole = readsWholeFile(file.size);
  const response = await fetch(link.url, {
    ...(whole ? {} : { headers: { range: `bytes=0-${FULL_TEXT_BYTES - 1}` } }),
    signal,
  });
  if (!response.ok) throw new Error(`The file answered ${response.status}`);
  const lines = fullTextLines(await response.text(), whole);
  return { lines, text: lines.join("\n"), widest: widestLine(lines) };
}

type Highlight = NonNullable<ReturnType<typeof lazyCodeHighlighter.highlight>>;
type Token = Highlight["tokens"][number][number];

/** Highlights the text once the highlighter has loaded (its first use loads it). */
function highlight(text: string, language: string): Promise<Highlight> {
  return new Promise((resolve) => {
    const result = lazyCodeHighlighter.highlight(
      { code: text, language, themes: lazyCodeHighlighter.getThemes() },
      resolve,
    );
    if (result) resolve(result);
  });
}

/** A token's colors, both themes, as the Markdown code blocks set them. */
function tokenStyle(token: Token): CSSProperties | undefined {
  const style: Record<string, string> = {};
  if (token.color) style["--sdm-c"] = token.color;
  for (const [key, value] of Object.entries(token.htmlStyle ?? {})) {
    if (key === "color") style["--sdm-c"] = value;
    else if (key !== "background-color" && key.startsWith("--")) style[key] = value;
  }
  return Object.keys(style).length > 0 ? (style as CSSProperties) : undefined;
}

/** Where each token starts in its line: a key that stays with the token. */
function tokenStarts(tokens: readonly Token[]): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const token of tokens) {
    starts.push(at);
    at += token.content.length;
  }
  return starts;
}

function Line({ line, tokens }: { line: string; tokens: Token[] | undefined }) {
  if (!tokens) return <>{line}</>;
  const starts = tokenStarts(tokens);
  return (
    <>
      {tokens.map((token, index) => (
        <span
          className="text-[var(--sdm-c,inherit)] dark:text-[var(--shiki-dark,var(--sdm-c,inherit))]"
          key={starts[index]}
          style={tokenStyle(token)}
        >
          {token.content}
        </span>
      ))}
    </>
  );
}

interface BlockProps {
  lines: readonly string[];
  /** The block's lines are lines[start, end). */
  start: number;
  end: number;
  tokens: Token[][] | undefined;
  /** The line number column's width, as CSS. */
  gutter: string;
}

/** A block's rows: a line number and the line. Wrap is read from the scroller through CSS. */
function BlockRows({ lines, start, end, tokens, gutter }: BlockProps) {
  const rows = [];
  for (let index = start; index < end; index += 1) {
    rows.push(
      <div className="flex min-h-5" key={index}>
        <span
          aria-hidden="true"
          className="sticky start-0 shrink-0 bg-card ps-3 pe-3 text-end text-muted-foreground/70 tabular-nums select-none"
          data-line-number={index + 1}
          style={{ width: gutter }}
        >
          {index + 1}
        </span>
        <code className="min-w-0 flex-1 pe-3 whitespace-pre group-data-[wrap]/text:break-words group-data-[wrap]/text:whitespace-pre-wrap">
          <Line line={lines[index] ?? ""} tokens={tokens?.[index]} />
        </code>
      </div>,
    );
  }
  return <>{rows}</>;
}

/** What a block shows: its lines when near the screen, else an empty box. */
interface BlockState {
  near: boolean;
  /** Its height in px when it last held its lines with Wrap on. */
  wrapped: number | null;
}

/**
 * A block of lines. It holds its rows only while near the visible part of the scroller (`root`);
 * elsewhere it is an empty box: 20 px a line without Wrap, the height it last had with Wrap on.
 */
function LineBlock(props: BlockProps & { root: HTMLElement | null }) {
  const { root, start, end } = props;
  const ref = useRef<HTMLDivElement>(null);
  // Without an observer (tests, very old browsers) every block holds its lines.
  const [state, setState] = useState<BlockState>(() => ({
    near: start === 0 || typeof IntersectionObserver === "undefined",
    wrapped: null,
  }));

  useEffect(() => {
    const element = ref.current;
    if (!element || !root || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.isIntersecting) {
          setState((last) => (last.near ? last : { ...last, near: true }));
          return;
        }
        setState((last) =>
          last.near
            ? {
                near: false,
                wrapped: root.hasAttribute("data-wrap")
                  ? entry.boundingClientRect.height
                  : last.wrapped,
              }
            : last,
        );
      },
      { root, rootMargin: NEAR_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);

  if (state.near) {
    return (
      <div data-line-block={start} ref={ref}>
        <BlockRows {...props} />
      </div>
    );
  }
  const height = (end - start) * LINE_PX;
  return (
    <div
      className="h-(--block-h) group-data-[wrap]/text:h-(--block-wrapped-h)"
      data-line-block={start}
      ref={ref}
      style={
        {
          "--block-h": `${height}px`,
          "--block-wrapped-h": `${state.wrapped ?? height}px`,
        } as CSSProperties
      }
    />
  );
}

export function TextView({ file }: { file: FileView }) {
  const [wrap, setWrap] = useState(() => wrapsByDefault(file));
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const loaded = useQuery({
    queryKey: ["file-text", file.id],
    queryFn: ({ signal }) => loadFullText(file, signal),
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: 1,
  });
  const language = viewLanguage(file);
  const text = loaded.data?.text;
  const colored = useQuery({
    queryKey: ["file-text-highlight", file.id, language],
    queryFn: () => highlight(text ?? "", language),
    enabled: text !== undefined && language !== "",
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
  });
  const note = cutNote(file.size);

  if (loaded.isError) {
    return (
      <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-border/80 bg-card p-6 text-center text-sm text-muted-foreground">
        The text couldn't load.
        <a
          className="underline underline-offset-2"
          download={file.name}
          href={downloadUrl(file.id)}
        >
          Download {file.name}
        </a>
      </div>
    );
  }
  if (!loaded.data) {
    return (
      <div
        aria-busy="true"
        className="flex min-h-40 items-center justify-center rounded-lg border border-border/80 bg-card"
      >
        <Spinner />
      </div>
    );
  }

  const { lines, widest } = loaded.data;
  const tokens = colored.data?.tokens;
  const digits = String(lines.length).length;
  const gutter = `calc(${digits}ch + 1.5rem)`;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border/80 bg-card">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 px-3 py-1.5 text-xs text-muted-foreground">
        <span className="tabular-nums">{lineCount(lines.length)}</span>
        {note ? (
          <span data-text-cut="">
            {note}{" "}
            <a
              className="underline underline-offset-2"
              download={file.name}
              href={downloadUrl(file.id)}
            >
              Download
            </a>
          </span>
        ) : null}
        <span className="ms-auto flex items-center gap-1">
          <Button
            aria-pressed={wrap}
            onClick={() => setWrap(!wrap)}
            size="xs"
            type="button"
            variant={wrap ? "secondary" : "ghost-muted"}
          >
            <WrapTextIcon aria-hidden="true" className="size-3.5" />
            Wrap
          </Button>
          <CopyButton label="Copy text" size="xs" value={() => loaded.data?.text ?? ""}>
            Copy
          </CopyButton>
        </span>
      </div>
      <div
        aria-label={`Text of ${file.name}`}
        className="group/text min-h-0 flex-1 overflow-auto font-mono text-xs leading-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        data-file-text=""
        data-wrap={wrap ? "" : undefined}
        ref={setScroller}
        role="region"
        tabIndex={0}
      >
        <div
          className="w-max min-w-[max(100%,var(--text-w))] py-2 group-data-[wrap]/text:w-auto group-data-[wrap]/text:min-w-full"
          style={{ "--text-w": `calc(${digits + widest}ch + 2.25rem)` } as CSSProperties}
        >
          {lineBlocks(lines.length).map(([start, end]) => (
            <LineBlock
              end={end}
              gutter={gutter}
              key={start}
              lines={lines}
              root={scroller}
              start={start}
              tokens={tokens}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
