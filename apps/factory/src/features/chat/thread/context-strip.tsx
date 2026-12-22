// The 36px row under the panel header while the opening post (or the task details) is scrolled
// out of view: quiet jumps back to it and to the Linked section. It overlays the list, so showing
// it never moves the replies, and hands a mouse wheel on to the list, which scrolls under it.
// After t3code@cba2f06 apps/web/src/components/settings/SettingsSidebarNav.tsx (stock row controls).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { ChevronUpIcon } from "lucide-react";
import type { WheelEvent } from "react";

import { Avatar } from "~/components/avatar";
import { TaskStatusGlyph } from "~/components/task-status";
import type { TaskStatus } from "~/lib/board";

type OpeningContext =
  | {
      kind: "thread";
      actor: string;
      /** The author's name; null while the board's people load, so no handle is read out. */
      author: string | null;
      preview: string;
    }
  | { kind: "task"; title: string; state: TaskStatus };

export function ContextStrip({
  opening,
  linkCount,
  showLinked,
  onOpening,
  onLinked,
  onWheel,
}: {
  opening: OpeningContext;
  linkCount: number;
  showLinked: boolean;
  onOpening: () => void;
  onLinked: () => void;
  /** A wheel over the strip: the list under it scrolls (lib/wheel.ts passWheel). */
  onWheel?: (event: WheelEvent<HTMLElement>) => void;
}) {
  return (
    <nav
      aria-label="Panel context"
      onWheel={onWheel}
      className="absolute inset-x-0 top-0 z-10 flex h-9 items-center border-b border-border bg-background surface-grain pe-3 has-[[data-context-row-main]:hover]:bg-accent transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none"
    >
      <Button
        variant="ghost"
        aria-label={
          opening.kind === "task"
            ? "Back to the task details"
            : opening.author === null
              ? "Back to the opening post"
              : `Back to the opening post by ${opening.author}`
        }
        className="min-w-0 flex-1 justify-start"
        // The whole row lights up while this part is hovered; the Linked jump keeps its own hover.
        data-context-row-main=""
        onClick={onOpening}
        type="button"
      >
        <ChevronUpIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        {opening.kind === "task" ? (
          <>
            <span className="shrink-0 text-sm leading-5 font-medium text-foreground">
              Task details
            </span>
            <TaskStatusGlyph status={opening.state} tooltip={false} />
            <span className="min-w-0 truncate text-sm leading-5 text-muted-foreground">
              {opening.title}
            </span>
          </>
        ) : (
          <>
            <span className="shrink-0 text-sm leading-5 font-medium text-foreground">
              Opening post
            </span>
            <Avatar actor={opening.actor} size="2xs" />
            <span className="min-w-0 truncate text-sm leading-5 text-muted-foreground">
              {opening.preview}
            </span>
          </>
        )}
      </Button>
      {showLinked ? (
        <Button
          className="shrink-0"
          onClick={onLinked}
          size="xs"
          type="button"
          variant="ghost-muted"
        >
          Linked · <span className="tabular-nums">{linkCount}</span>
        </Button>
      ) : null}
    </nav>
  );
}
