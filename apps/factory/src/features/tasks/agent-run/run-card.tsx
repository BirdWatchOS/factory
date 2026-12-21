// The run card (D150; docs/plans/board/04-tasks.md, "How progress shows"), in the task body's run
// slot (task-details.tsx): while a run is open, its state ("Starting your machine", "Working",
// "Waiting for Maya"), how long it has worked, its current tool when the run's hints name one,
// and "Subscription"; after it ends, the latest run's summary ("Finished", "Stopped by Toan",
// "Failed" with the reason). Everyone who can read the task sees it. Reply (while the run waits
// for an answer) posts a reply that mentions the agent, which starts its next turn. Stop, Show
// instructions (the first message as the agent got it, and the sender's note), Show work (the
// sender only) and Send again (after an end, while the header's Send menu can open). It follows
// the run's live hints (run-hints.ts) for the current tool; the board's changed events bring each
// new state in the task view's summary.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import { useQuery } from "@tanstack/react-query";
import { BotIcon, ChevronRightIcon, CornerDownLeftIcon, RotateCwIcon } from "lucide-react";
import { useId, useState } from "react";

import { useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { useSend } from "~/features/chat/composer/send";
import { actorName, type MessageView, newKey } from "~/lib/board";

import { taskRunQuery } from "./api";
import { useRunTool } from "./run-hints";
import {
  agentMention,
  askedOf,
  costText,
  elapsedText,
  isOpenRun,
  PENDING_RUN,
  runStateLabel,
  type RunSummary,
} from "./run-model";
import { RunWork } from "./run-work";
import { openSendMenuFor, useSendMenuAvailable } from "./send-menu";
import { StopRunButton } from "./stop-run";

type TaskEvents = ReadonlyArray<{ type: string; payload?: unknown }>;

/** The time line: "12 min" while it works, "Worked 12 min" after. */
function Elapsed({ run }: { run: Pick<RunSummary, "startedAt" | "endedAt"> }) {
  const now = useNowSecond();
  if (run.startedAt === null) return null;
  const ms = (run.endedAt ?? now) - run.startedAt;
  return (
    <span className="tabular-nums" suppressHydrationWarning>
      {run.endedAt === null ? elapsedText(ms) : `Worked ${elapsedText(ms)}`}
    </span>
  );
}

export function RunCard({
  root,
  canPost,
  taskEvents,
}: {
  root: MessageView;
  /** You may post in the task: Reply, Stop and Send again. */
  canPost: boolean;
  /** The task's history (getThread's taskEvents), for who the run waits for. */
  taskEvents?: TaskEvents | undefined;
}) {
  const summary = root.task?.run ?? null;
  if (!summary || root.deleted) return null;
  return <RunCardBody canPost={canPost} root={root} summary={summary} taskEvents={taskEvents} />;
}

function RunCardBody({
  root,
  summary,
  canPost,
  taskEvents,
}: {
  root: MessageView;
  summary: RunSummary;
  canPost: boolean;
  taskEvents: TaskEvents | undefined;
}) {
  const me = useMe();
  const names = useActorNames();
  const nameOf = (actor: string) => names.get(actor) ?? actorName(actor);
  const pending = summary.id === PENDING_RUN;
  const detail = useQuery({ ...taskRunQuery(root.board, root.id), enabled: !pending });
  // The summary in the task view is the newest word on the state; the detail adds the rest.
  const run = detail.data && detail.data.id === summary.id ? detail.data : null;
  const tool = useRunTool(pending ? null : summary.id);
  const [instructions, setInstructions] = useState(false);
  const [work, setWork] = useState(false);
  const instructionsId = useId();
  const open = isOpenRun(summary);
  const asked = askedOf(taskEvents, summary.id);
  const state = runStateLabel(
    { ...summary, stoppedBy: run?.stoppedBy ?? null },
    me.principal,
    nameOf,
    asked,
  );
  const isSender = summary.sender === me.principal;
  const finished = root.task?.status === "done" || root.task?.status === "canceled";
  // Send again opens the header's Send menu, so it shows only while that menu can open.
  const sendable = useSendMenuAvailable(root.board, root.id);
  const failed = !open && summary.outcome !== "completed";

  return (
    <section
      aria-label="Agent run"
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm",
        failed && "border-destructive/30",
      )}
      data-run-card={open ? "open" : "ended"}
      tabIndex={-1}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <BotIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="font-medium" role="status">
          {state}
        </span>
        <span className="text-muted-foreground text-xs">
          <Elapsed run={summary} />
          {open && tool ? <> · {tool}</> : null}
          {run ? <> · {costText(run)}</> : null}
        </span>
        <span className="ms-auto flex items-center gap-1">
          {open && canPost ? <StopRunButton root={root} run={summary} /> : null}
          {!open && canPost && !finished && sendable ? (
            <Button
              onClick={() => openSendMenuFor(root.board, root.id)}
              size="xs"
              type="button"
              variant="outline"
            >
              <RotateCwIcon aria-hidden="true" />
              Send again
            </Button>
          ) : null}
        </span>
      </div>
      {!open && run?.error && summary.outcome !== "completed" ? (
        <p className="text-destructive-foreground text-xs wrap-anywhere">{run.error}</p>
      ) : null}
      {summary.state === "waiting" && open && canPost ? (
        <ReplyBox root={root} run={summary} />
      ) : null}
      {run ? (
        <div className="flex flex-wrap gap-1">
          <Button
            aria-controls={instructionsId}
            aria-expanded={instructions}
            onClick={() => setInstructions(!instructions)}
            size="xs"
            type="button"
            variant="ghost-muted"
          >
            <ChevronRightIcon
              aria-hidden="true"
              className={cn("transition-transform", instructions && "rotate-90")}
            />
            Show instructions
          </Button>
          {isSender ? (
            <Button
              aria-expanded={work}
              onClick={() => setWork(!work)}
              size="xs"
              type="button"
              variant="ghost-muted"
            >
              <ChevronRightIcon
                aria-hidden="true"
                className={cn("transition-transform", work && "rotate-90")}
              />
              Show work
            </Button>
          ) : null}
        </div>
      ) : detail.isError ? (
        <p className="text-muted-foreground text-xs">
          Couldn't load the run's details.{" "}
          <button
            className="font-medium underline underline-offset-2"
            onClick={() => void detail.refetch()}
            type="button"
          >
            Retry
          </button>
        </p>
      ) : null}
      {run && instructions ? (
        <div
          className="flex flex-col gap-2 rounded-md bg-muted/40 p-2 text-muted-foreground text-xs"
          id={instructionsId}
        >
          <p className="whitespace-pre-wrap wrap-anywhere">{run.prompt}</p>
          {run.note ? (
            <p className="whitespace-pre-wrap wrap-anywhere">
              <span className="font-medium text-foreground">Note for Claude:</span> {run.note}
            </p>
          ) : null}
        </div>
      ) : null}
      {run && isSender ? <RunWork onOpenChange={setWork} open={work} run={run} /> : null}
    </section>
  );
}

/** While the run waits for an answer: a reply that mentions the agent starts its next turn. */
function ReplyBox({ root, run }: { root: MessageView; run: RunSummary }) {
  const send = useSend({ board: root.board, root: root.id });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const id = useId();
  const submit = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    const result = await send({ text: `${agentMention(run)} ${body}`, idempotencyKey: newKey() });
    setSending(false);
    if (result.ok) setText("");
  };
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="sr-only" htmlFor={id}>
        Reply to Claude
      </label>
      <Textarea
        id={id}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit();
          }
        }}
        placeholder="Reply to Claude…"
        rows={2}
        value={text}
      />
      <Button className="self-end" disabled={!text.trim() || sending} size="xs" type="submit">
        <CornerDownLeftIcon aria-hidden="true" />
        Reply
      </Button>
    </form>
  );
}
