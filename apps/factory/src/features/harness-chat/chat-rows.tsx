// The rows of a chat: the person's messages as bubbles on the right (auto-continue's messages
// among them, labeled), the harness's messages as Markdown, tool calls as compact rows that open
// to show their input and output, how a chat turn ended, notices, and the working line at the end.
// After t3code@cba2f06 apps/web/src/components/chat/TimelineUserMessageRow.tsx (the bubble),
// apps/web/src/components/chat/WorkLog.tsx and TimelineWorkEntryRow.tsx (the tool rows and
// their expanded body), and TimelineSystemDivider.tsx (how a chat turn ended).
import type { ToolKind } from "@birdwatch/factory-harness-provider";
import { Markdown } from "@birdwatch/factory-ui/src/components/markdown";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { TimelineSystemDivider } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineSystemDivider";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import {
  BotIcon,
  ChevronRightIcon,
  CircleStopIcon,
  FilePenIcon,
  FileTextIcon,
  GlobeIcon,
  InfoIcon,
  type LucideIcon,
  OctagonXIcon,
  PlugIcon,
  RefreshCwIcon,
  TerminalIcon,
  TriangleAlertIcon,
  UnplugIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { useId, useState } from "react";

import {
  type AutoContinue,
  type EndedOutcome,
  type ToolItem,
  toolInputText,
  toolSummary,
} from "./rows";

/** The chat's lane: centered at the chat width, with the page's side padding. */
export const CHAT_LANE = "chat-content-lane px-4 sm:px-6";

const TOOL_ICONS: Record<ToolKind, LucideIcon> = {
  command: TerminalIcon,
  file_change: FilePenIcon,
  read: FileTextIcon,
  web: GlobeIcon,
  mcp: PlugIcon,
  subagent: BotIcon,
  other: WrenchIcon,
};

const STATUS_LABELS: Partial<Record<ToolItem["status"], string>> = {
  failed: "Failed",
  denied: "Denied",
  interrupted: "Stopped",
};

/**
 * The person's message. Pending: sent from this tab and not yet in the events. auto: auto-continue
 * sent it after a chat turn reached the chat turn time limit; a label above says so.
 */
export function PersonMessage({
  text,
  pending = false,
  auto = null,
}: {
  text: string;
  pending?: boolean;
  auto?: AutoContinue | null;
}) {
  return (
    <div className="flex flex-col items-end gap-1">
      {auto ? (
        <h3 className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
          <RefreshCwIcon aria-hidden className="size-3 shrink-0" />
          Auto-continue {auto.n} of {auto.of}
        </h3>
      ) : null}
      <div
        aria-busy={pending || undefined}
        className={cn(
          "min-w-0 max-w-[80%] whitespace-pre-wrap rounded-2xl bg-message p-3 text-message-foreground text-sm leading-[21px] wrap-anywhere",
          pending && "opacity-60",
          auto && "bg-transparent text-muted-foreground ring-1 ring-border ring-inset",
        )}
        data-user-message-bubble=""
      >
        {auto ? null : <h3 className="sr-only">You</h3>}
        {text}
      </div>
    </div>
  );
}

/**
 * The page's own origin, the only one Markdown images may load from. The same as
 * components/message-text.tsx, kept here so the chat does not load the board's message code.
 */
const pageOrigin = createIsomorphicFn()
  .server(() => getRequestUrl({ xForwardedHost: true, xForwardedProto: true }).origin)
  .client(() => window.location.origin);

const renderMention = (actor: string) => `@${actor}`;
// The harness's "#12" means an issue or a pull request, not a board thread.
const renderNumber = (number: number) => `#${number}`;

/** A message from the harness, as Markdown. */
export function AssistantMessage({ text }: { text: string }) {
  return (
    <div className="min-w-0">
      <h3 className="sr-only">Claude Code</h3>
      <Markdown
        className="min-w-0 text-sm leading-[21px] text-foreground [&>:first-child]:mt-0! [&>:last-child]:mb-0!"
        origin={pageOrigin()}
        renderMention={renderMention}
        renderThreadLink={renderNumber}
      >
        {text}
      </Markdown>
    </div>
  );
}

const DETAIL_CLASS =
  "max-h-64 cursor-text overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 px-2.5 py-2 font-mono text-2xs text-secondary-label leading-relaxed select-text";

function ToolDetail({
  label,
  text,
  truncated,
}: {
  label: string;
  text: string;
  truncated: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-2xs font-medium text-muted-foreground">
        {label}
        {truncated ? " (cut short)" : ""}
      </span>
      <pre className={DETAIL_CLASS}>{text === "" ? "(empty)" : text}</pre>
    </div>
  );
}

/** One tool call: its kind's icon, name and input on one line; click to see input and output. */
export function ToolCallRow({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const Icon = TOOL_ICONS[item.tool] ?? WrenchIcon;
  const summary = toolSummary(item);
  const status = STATUS_LABELS[item.status];
  const failed = item.status === "failed" || item.status === "denied";
  return (
    <div className="min-w-0">
      <button
        aria-controls={detailsId}
        aria-expanded={open}
        className="flex min-h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-0.5 text-left text-sm leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        <span className="flex size-6 shrink-0 items-center justify-center">
          {item.status === "running" ? (
            <Spinner aria-hidden size="sm" tone="muted" />
          ) : (
            <Icon
              aria-hidden
              className={cn(
                "size-4 shrink-0 stroke-2",
                failed ? "text-destructive" : "text-icon-muted",
              )}
            />
          )}
        </span>
        <span className="shrink-0 font-medium text-secondary-label">{item.name}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{summary}</span>
        {status ? (
          <span
            className={cn(
              "flex shrink-0 items-center gap-1 text-xs",
              failed ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {failed ? <XIcon aria-hidden className="size-3" /> : null}
            {status}
          </span>
        ) : null}
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-icon-muted opacity-70 transition-transform duration-200",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? (
        <div className="ms-7 mt-1 mb-2 flex flex-col gap-2" id={detailsId}>
          <ToolDetail label="Input" text={toolInputText(item)} truncated={item.input.truncated} />
          {item.output ? (
            <ToolDetail label="Output" text={item.output.text} truncated={item.output.truncated} />
          ) : item.status === "running" ? (
            <p className="text-2xs text-muted-foreground">Running…</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const ENDED: Record<EndedOutcome, { label: string; icon: LucideIcon; danger: boolean }> = {
  interrupted: { label: "Stopped", icon: CircleStopIcon, danger: false },
  failed: { label: "Failed", icon: OctagonXIcon, danger: true },
  lost: { label: "Lost", icon: UnplugIcon, danger: true },
};

/** A chat turn that did not complete, with the error when there is one. */
export function TurnEndedRow({
  outcome,
  message,
}: {
  outcome: EndedOutcome;
  message: string | null;
}) {
  const ended = ENDED[outcome];
  return (
    <div role={ended.danger ? "alert" : undefined}>
      <TimelineSystemDivider
        detail={message}
        icon={ended.icon}
        label={ended.label}
        tone={ended.danger ? "danger" : "neutral"}
        wrapDetail
      />
    </div>
  );
}

/** A short muted line, such as "Starting it again (attempt 2 of 3)". */
export function NoticeRow({ level, message }: { level: "info" | "warning"; message: string }) {
  const Icon = level === "warning" ? TriangleAlertIcon : InfoIcon;
  return (
    <p className="flex min-w-0 items-start gap-1.5 px-0.5 text-xs leading-5 text-muted-foreground">
      <Icon
        aria-hidden
        className={cn("mt-[3px] size-3.5 shrink-0", level === "warning" && "text-warning")}
      />
      <span className="min-w-0 wrap-anywhere">{message}</span>
    </p>
  );
}

function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function Elapsed({ since }: { since: string }) {
  const now = useNowSecond();
  const start = Date.parse(since);
  if (Number.isNaN(start)) return null;
  return (
    <span className="tabular-nums" suppressHydrationWarning>
      {elapsedText(now - start)}
    </span>
  );
}

/** The line at the end of the chat while a chat turn runs. */
export function WorkingRow({
  phase,
  since,
  stopping = false,
  host = "sandbox",
}: {
  phase: "sending" | "starting" | "working";
  since?: string | null;
  stopping?: boolean;
  /** The session's host, for the starting line. */
  host?: "sandbox" | "machine";
}) {
  const label = stopping
    ? "Stopping…"
    : phase === "sending"
      ? "Sending…"
      : phase === "starting"
        ? host === "machine"
          ? "Starting on your machine…"
          : "Starting the sandbox…"
        : "Working…";
  return (
    <div className="flex min-h-6 items-center gap-1.5 px-0.5 text-sm text-muted-foreground">
      <span className="flex size-6 shrink-0 items-center justify-center">
        <Spinner aria-hidden size="sm" tone="muted" />
      </span>
      <span role="status">{label}</span>
      {since ? (
        <span className="text-xs">
          <Elapsed since={since} />
        </span>
      ) : null}
    </div>
  );
}
