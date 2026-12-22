// The chat's scrolling stays smooth only while React Compiler compiles the components and hooks
// that render on every scroll step. When it cannot compile one, it skips it without a word, and
// a long thread re-renders every row on each step (55-191 ms frames with 600 replies). This runs
// the compiler the way `next build` does and fails on any skipped function in these files.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

type CompilerEvent = { kind: string; fnName?: string | null; detail?: unknown };
type Babel = {
  transformSync: (code: string, options: Record<string, unknown>) => unknown;
};

const require = createRequire(import.meta.url);
// The Babel that Next.js bundles and runs React Compiler with (reactCompiler in next.config.ts).
const babel = require("next/dist/compiled/babel/core") as Babel;
const compiler = require("babel-plugin-react-compiler") as unknown;

function compile(path: string): CompilerEvent[] {
  const file = fileURLToPath(new URL(path, import.meta.url));
  const events: CompilerEvent[] = [];
  babel.transformSync(readFileSync(file, "utf8"), {
    filename: file,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["typescript", "jsx"] },
    plugins: [
      [
        compiler,
        {
          panicThreshold: "none",
          logger: { logEvent: (_file: string, event: CompilerEvent) => events.push(event) },
        },
      ],
    ],
  });
  return events;
}

/** The files on the scroll path of the channel and thread lists, and what each must compile. */
const HOT_PATH: Record<string, string[]> = {
  "./thread/thread-view.tsx": ["ThreadView", "ThreadBody", "ReplyItem"],
  "./thread/use-thread-pages.ts": ["useThreadPages"],
  "./thread/panel-scroll-pill.tsx": ["PanelScrollPill"],
  "./timeline/channel-timeline.tsx": ["ChannelTimeline", "ChannelTimelineBody"],
  "./timeline/use-channel-pages.ts": [],
  "./message/message-row.tsx": ["MessageRow"],
  // Each row's timestamp and "via" tooltips.
  "../../components/list-tooltip.tsx": ["ListTooltipTrigger"],
  "./message/timeline-actions.tsx": ["TimelineActionsProvider"],
  "./composer/failed-sends.ts": ["useFailedSends"],
  // Renders inside its row (not lazily) while you edit, so Up opens it at once.
  "./composer/message-editor.tsx": ["MessageEditor"],
};

describe("React Compiler on the chat's scroll path", () => {
  for (const [path, names] of Object.entries(HOT_PATH)) {
    it(`compiles every function in ${path}`, () => {
      const events = compile(path);
      const skipped = events
        .filter((event) => event.kind !== "CompileSuccess" && event.kind !== "CompileSkip")
        .filter((event) => event.kind.startsWith("Compile") || event.kind === "PipelineError")
        .map((event) => JSON.stringify(event.detail ?? event).slice(0, 300));
      expect(skipped).toEqual([]);
      const compiled = events
        .filter((event) => event.kind === "CompileSuccess")
        .map((event) => event.fnName);
      expect(compiled).toEqual(expect.arrayContaining(names));
      // Compiling a large file takes seconds while the whole suite runs at once.
    }, 60_000);
  }
});
