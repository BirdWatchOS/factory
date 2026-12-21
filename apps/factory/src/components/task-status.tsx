// A task's status as Linear shows it: one glyph per status, its name and its menu key, and the
// assignee chip. The glyphs are our own drawings after Linear's shapes (no Linear assets): a
// dashed ring for Backlog, an empty ring for Todo, a ring with a half and a three-quarter pie for
// In Progress and In Review, and a filled disc with a check or an x for Done and Canceled.
// The list itself (ids, names, categories) is the backend's, so both sides agree.
import {
  TASK_STATUSES as STATUS_LIST,
  type TaskStatus,
} from "@birdwatch/factory-backend/lib/taskStatus";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import type { ReactNode } from "react";

import { authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { Chip } from "~/components/chip";
import { useActorNames } from "~/features/chat/queries";

export type { TaskStatus };

export interface TaskStatusInfo {
  id: TaskStatus;
  /** "In Progress". */
  label: string;
  /** The number key that picks it in the status menu, "1" to "6". */
  key: string;
  /** Glyph colour, one token per status. Written out in full so Tailwind sees every class. */
  tone: string;
}

const TONES: Record<TaskStatus, string> = {
  backlog: "text-muted-foreground",
  todo: "text-muted-foreground",
  in_progress: "text-warning",
  in_review: "text-success",
  done: "text-info",
  canceled: "text-muted-foreground",
};

/** The six statuses in Linear's order, with their menu keys 1 to 6. */
export const TASK_STATUSES: readonly TaskStatusInfo[] = STATUS_LIST.map((status, index) => ({
  id: status.id,
  label: status.name,
  key: String(index + 1),
  tone: TONES[status.id],
}));

const BY_ID = new Map(TASK_STATUSES.map((status) => [status.id, status]));

/** The status as people read it: "In Progress". */
export function taskStatusLabel(status: TaskStatus): string {
  return BY_ID.get(status)?.label ?? status;
}

/** Backlog, Todo, In Progress or In Review: work that is not finished. */
export function isOpenStatus(status: TaskStatus): boolean {
  return status !== "done" && status !== "canceled";
}

// 14 by 14, so the strokes land on whole pixels at the 14px size Linear uses. Each glyph is a
// list of SVG parts, so React (TaskStatusGlyph) and the description editor's #12 links
// (statusGlyphElement) draw the same shapes.
interface GlyphPart {
  tag: "circle" | "path";
  attrs: Record<string, string | number>;
  className?: string;
}

const RING = {
  cx: 7,
  cy: 7,
  r: 6,
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.5,
};
const DISC = { cx: 7, cy: 7, r: 7, fill: "currentColor" };
const MARK = { fill: "none", "stroke-linecap": "round", "stroke-width": 1.5 };

const SHAPES: Record<TaskStatus, readonly GlyphPart[]> = {
  // Twelve dashes around the ring.
  backlog: [{ tag: "circle", attrs: { ...RING, "stroke-dasharray": "1.6 1.54" } }],
  todo: [{ tag: "circle", attrs: RING }],
  in_progress: [
    { tag: "circle", attrs: RING },
    { tag: "path", attrs: { d: "M7 3.5A3.5 3.5 0 0 1 7 10.5Z", fill: "currentColor" } },
  ],
  in_review: [
    { tag: "circle", attrs: RING },
    { tag: "path", attrs: { d: "M7 3.5A3.5 3.5 0 1 1 3.5 7H7Z", fill: "currentColor" } },
  ],
  done: [
    { tag: "circle", attrs: DISC },
    {
      tag: "path",
      attrs: { ...MARK, d: "M4.4 7.2l1.8 1.8 3.5-3.6", "stroke-linejoin": "round" },
      className: "stroke-background",
    },
  ],
  canceled: [
    { tag: "circle", attrs: DISC },
    { tag: "path", attrs: { ...MARK, d: "M5 5l4 4M9 5l-4 4" }, className: "stroke-background" },
  ],
};

/** An SVG attribute's React name: stroke-width is strokeWidth. */
function reactName(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function shape(status: TaskStatus): ReactNode {
  return SHAPES[status].map((part, index) => {
    const props = Object.fromEntries(
      Object.entries(part.attrs).map(([name, value]) => [reactName(name), value]),
    );
    const Tag = part.tag;
    // oxlint-disable-next-line react/no-array-index-key -- a glyph's parts never move
    return <Tag className={part.className} key={index} {...props} />;
  });
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * The status glyph as a DOM element, hidden from screen readers: for the description editor's
 * #12 links, which ProseMirror draws without React.
 */
export function statusGlyphElement(status: TaskStatus, doc: Document = document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 14 14");
  svg.setAttribute("class", cn("size-3.5 shrink-0", BY_ID.get(status)?.tone));
  svg.setAttribute("data-status", status);
  for (const part of SHAPES[status]) {
    const element = doc.createElementNS(SVG_NS, part.tag);
    for (const [name, value] of Object.entries(part.attrs)) {
      element.setAttribute(name, String(value));
    }
    if (part.className) element.setAttribute("class", part.className);
    svg.append(element);
  }
  return svg;
}

/**
 * The status glyph (14px), named for screen readers, with the name in a tooltip. `decorative`
 * hides it from screen readers and drops the tooltip, for places that show the name beside it.
 */
export function TaskStatusGlyph({
  status,
  tooltip = true,
  decorative = false,
  className,
}: {
  status: TaskStatus;
  tooltip?: boolean;
  decorative?: boolean;
  className?: string;
}) {
  const label = taskStatusLabel(status);
  const glyph = (
    <svg
      {...(decorative ? { "aria-hidden": true } : { "aria-label": label, role: "img" })}
      className={cn("size-3.5 shrink-0", BY_ID.get(status)?.tone, className)}
      data-status={status}
      viewBox="0 0 14 14"
    >
      {shape(status)}
    </svg>
  );
  if (!tooltip || decorative) return glyph;
  return <SharedTooltipTrigger label={label} render={glyph} />;
}

/** A person as a small chip: avatar and name, with the full name in a tooltip. */
export function AssigneeChip({
  actor,
  name,
  className,
}: {
  actor: string;
  name?: string | null;
  className?: string;
}) {
  const names = useActorNames();
  const author = authorDisplay(actor, names, name);
  return (
    <SharedTooltipTrigger
      label={`${author.name}${author.via ? ` via ${author.via}` : ""}`}
      render={<Chip className={cn("max-w-full", className)} size="sm" />}
    >
      <Avatar actor={actor} size="xs" className="size-3.5 text-3xs [&_svg]:size-2.5" />
      <span className="min-w-0 truncate">{author.name}</span>
    </SharedTooltipTrigger>
  );
}
