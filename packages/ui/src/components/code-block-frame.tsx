// The frame of Streamdown's code block (the card, the language row, the Download and Copy buttons and
// the line numbers) for code Streamdown does not draw itself: the task description editor's code
// blocks, and the highlighted blocks of Markdown text (MarkdownCodeBlock). With the same markup and
// classes, the host CSS draws them all alike, so the editor swaps in for the read-only view without
// the block changing height. The class names are Streamdown 2.8.1's (its code block container,
// header, actions, body and numbered line); check them when Streamdown changes.
// MarkdownCodeBlock is the code block Markdown text draws for a language the highlighter knows
// (markdown.tsx passes it to Streamdown as a renderer). Streamdown's own block first draws plain
// code and asks for colours after that frame has painted, so even code the highlighter already
// knows painted plain first and changed colour a frame or more later. This one draws the colours
// in its first frame whenever the highlighter has the language and themes (highlightNow), and
// otherwise draws Streamdown's plain block until they come.
// Ours, written for Factory.
import { type CSSProperties, type ReactNode, use, useEffect, useState } from "react";
import {
  CodeBlockContainer,
  CodeBlockCopyButton,
  CodeBlockDownloadButton,
  CodeBlockHeader,
  type CustomRendererProps,
  type HighlightResult,
  StreamdownContext,
} from "streamdown";

import { cn } from "../lib/utils";
import { highlightNow, lazyCodeHighlighter } from "./markdown-code";

/** Streamdown's code block container. */
export const CODE_BLOCK_CLASS =
  "relative my-4 flex w-full flex-col gap-2 rounded-xl border border-border bg-sidebar p-2";

/** Streamdown's code block body, which holds the lines. */
export const CODE_BLOCK_BODY_CLASS =
  "overflow-x-auto rounded-md border border-border bg-background p-4 text-sm";

/** A line's number, as Streamdown draws it before each line. */
const LINE_NUMBER_CLASS =
  "mr-4 inline-block w-6 text-right font-mono text-[13px] text-muted-foreground/50 select-none";

/** The language row and, over the card's corner, Download and Copy, as Streamdown draws them. */
export function CodeBlockTop({ code, language }: { code: string; language: string }) {
  return (
    <>
      <CodeBlockHeader language={language} />
      <div className="pointer-events-none absolute top-2 right-2 z-10 flex items-center">
        <div
          className="pointer-events-auto flex shrink-0 items-center gap-2 rounded-md border border-sidebar bg-sidebar/80 px-1.5 py-1 supports-[backdrop-filter]:bg-sidebar/70 supports-[backdrop-filter]:backdrop-blur"
          data-streamdown="code-block-actions"
        >
          <CodeBlockDownloadButton code={code} language={language} />
          <CodeBlockCopyButton code={code} />
        </div>
      </div>
    </>
  );
}

/**
 * Numbers for `count` lines, each drawn as Streamdown draws a line (a block holding its number),
 * so a number takes the height of the line beside it. The column is in the code's font, as
 * Streamdown's lines are: a line of the body's font holding a number in the code font is taller
 * than a line of code, and made the editor's block 2px taller than the read-only view's.
 */
export function CodeLineNumbers({ count }: { count: number }): ReactNode {
  return (
    <span aria-hidden="true" className="shrink-0 font-mono select-none">
      {Array.from({ length: count }, (_, index) => (
        <span className="block" key={index}>
          <span className={LINE_NUMBER_CLASS}>{index + 1}</span>
        </span>
      ))}
    </span>
  );
}

// ---------- a highlighted block in Markdown text ----------

/** A numbered line, as Streamdown draws one: its number is the line's ::before. */
const NUMBERED_LINE_CLASS = cn(
  "block",
  "before:content-[counter(line)]",
  "before:inline-block",
  "before:[counter-increment:line]",
  "before:w-6",
  "before:mr-4",
  "before:text-[13px]",
  "before:text-right",
  "before:text-muted-foreground/50",
  "before:font-mono",
  "before:select-none",
);

/** Streamdown's metastring words: "startLine=5" numbers from 5, "noLineNumbers" hides them. */
const START_LINE = /startLine=(\d+)/;
const NO_LINE_NUMBERS = /\bnoLineNumbers\b/;

/** The code Streamdown highlights: without its trailing newlines. */
function withoutTrailingNewlines(code: string): string {
  return code.replace(/\n+$/, "");
}

/** The lines as Streamdown draws them before their colours come: one plain token each. */
function plainResult(code: string): HighlightResult {
  return {
    bg: "transparent",
    fg: "inherit",
    tokens: code
      .split("\n")
      .map((line) => [
        { content: line, color: "inherit", bgColor: "transparent", htmlStyle: {}, offset: 0 },
      ]),
  } as HighlightResult;
}

/** A CSS text ("a: b; c: d") as style properties, as Streamdown reads a result's root style. */
function styleProperties(text: string): Record<string, string> {
  const style: Record<string, string> = {};
  for (const part of text.split(";")) {
    const at = part.indexOf(":");
    if (at <= 0) continue;
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (name && value) style[name] = value;
  }
  return style;
}

/** A max height as Streamdown sets it on the body: none for 0, "none" or Infinity. */
function maxHeightOf(value: number | string | undefined): string | undefined {
  if (value === undefined || value === 0 || value === Number.POSITIVE_INFINITY) return undefined;
  if (typeof value === "number")
    return Number.isFinite(value) && value > 0 ? `${value}px` : undefined;
  return value === "0" || value === "none" || value === "Infinity" ? undefined : value;
}

/**
 * The code's colours: at once when the highlighter has the language and themes, else null until
 * they come (the block draws plain meanwhile).
 */
function useHighlightedCode(
  code: string,
  language: string,
  isIncomplete: boolean,
): HighlightResult | null {
  const themes = lazyCodeHighlighter.getThemes();
  const now = highlightNow({ code, language: language as never, themes, isIncomplete });
  const key = `${language}\n${isIncomplete ? "…" : ""}${code}`;
  const [late, setLate] = useState<{ key: string; result: HighlightResult } | null>(null);
  const missing = now === null;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    const done = (result: HighlightResult) => {
      if (live) setLate({ key, result });
    };
    const result = lazyCodeHighlighter.highlight(
      { code, language: language as never, themes, isIncomplete },
      done,
    );
    // Loaded between the draw and this effect: the colours go in with the next draw.
    if (result) queueMicrotask(() => done(result));
    return () => {
      live = false;
    };
  }, [code, isIncomplete, key, language, missing, themes]);
  return now ?? (late?.key === key ? late.result : null);
}

/** Streamdown's code block body: the lines, numbered, in their colours once they have them. */
function CodeBlockBody({
  result,
  language,
  lineNumbers,
  startLine,
  maxHeight,
}: {
  result: HighlightResult;
  language: string;
  lineNumbers: boolean;
  startLine: number | undefined;
  maxHeight: string | undefined;
}) {
  const preStyle: Record<string, string> = {};
  if (result.bg) preStyle["--sdm-bg"] = result.bg;
  if (result.fg) preStyle["--sdm-fg"] = result.fg;
  if (result.rootStyle) Object.assign(preStyle, styleProperties(result.rootStyle));
  return (
    <div
      className={cn(
        // The code element's class, which Streamdown passes on to the body and its pre.
        `language-${language}`,
        maxHeight ? "overflow-y-auto" : null,
        "overflow-x-auto rounded-md border border-border bg-background p-4 text-sm",
      )}
      data-language={language}
      data-streamdown="code-block-body"
      style={maxHeight ? { maxHeight } : undefined}
    >
      <pre
        className={cn(
          `language-${language}`,
          "bg-[var(--sdm-bg,inherit)] dark:bg-[var(--shiki-dark-bg,var(--sdm-bg,inherit))]",
        )}
        style={preStyle as CSSProperties}
      >
        <code
          className={lineNumbers ? "[counter-increment:line_0] [counter-reset:line]" : undefined}
          style={
            lineNumbers && startLine && startLine > 1
              ? { counterReset: `line ${startLine - 1}` }
              : undefined
          }
        >
          {result.tokens.map((line, row) => (
            // oxlint-disable-next-line react/no-array-index-key -- a line's place is its identity
            <span className={lineNumbers ? NUMBERED_LINE_CLASS : "block"} key={row}>
              {line.length === 0 || (line.length === 1 && line[0]?.content === "")
                ? "\n"
                : line.map((token, index) => {
                    const style: Record<string, string> = {};
                    let background = Boolean(token.bgColor);
                    if (token.color) style["--sdm-c"] = token.color;
                    if (token.bgColor) style["--sdm-tbg"] = token.bgColor;
                    for (const [name, value] of Object.entries(token.htmlStyle ?? {})) {
                      if (name === "color") style["--sdm-c"] = value;
                      else if (name === "background-color") {
                        style["--sdm-tbg"] = value;
                        background = true;
                      } else style[name] = value;
                    }
                    return (
                      <span
                        className={cn(
                          "text-[var(--sdm-c,inherit)]",
                          "dark:text-[var(--shiki-dark,var(--sdm-c,inherit))]",
                          background && "bg-[var(--sdm-tbg)]",
                          background && "dark:bg-[var(--shiki-dark-bg,var(--sdm-tbg))]",
                        )}
                        // oxlint-disable-next-line react/no-array-index-key -- a token's place in its line is its identity
                        key={index}
                        style={style as CSSProperties}
                        {...token.htmlAttrs}
                      >
                        {token.content}
                      </span>
                    );
                  })}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

/**
 * A fenced code block of Markdown text, drawn as Streamdown draws it, in its colours from its
 * first frame when the highlighter has its language and themes. markdown.tsx passes it to
 * Streamdown as the renderer of every language the highlighter knows.
 */
export function MarkdownCodeBlock({ code, isIncomplete, language, meta }: CustomRendererProps) {
  const context = use(StreamdownContext);
  const lines = withoutTrailingNewlines(code);
  const highlighted = useHighlightedCode(lines, language, isIncomplete);
  const start = meta ? START_LINE.exec(meta) : null;
  const startLine = start ? Number.parseInt(start[1] ?? "", 10) : undefined;
  return (
    <CodeBlockContainer dir="ltr" isIncomplete={isIncomplete} language={language}>
      <CodeBlockTop code={code} language={language} />
      <CodeBlockBody
        language={language}
        lineNumbers={!(meta && NO_LINE_NUMBERS.test(meta)) && context.lineNumbers !== false}
        maxHeight={maxHeightOf(context.codeBlockMaxHeight)}
        result={highlighted ?? plainResult(lines)}
        startLine={startLine !== undefined && startLine >= 1 ? startLine : undefined}
      />
    </CodeBlockContainer>
  );
}
