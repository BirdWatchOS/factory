// The frame of Streamdown's code block (the card, the language row, the Download and Copy buttons and
// the line numbers) for code Streamdown does not draw itself: the task description editor's code
// blocks. With the same markup and classes, the host CSS draws both alike, so the editor swaps in
// for the read-only view without the block changing height. The class names are Streamdown
// 2.8.1's (its code block container, header, actions, body and numbered line); check them when
// Streamdown changes.
// Ours, written for Factory.
import type { ReactNode } from "react";
import { CodeBlockCopyButton, CodeBlockDownloadButton, CodeBlockHeader } from "streamdown";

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
