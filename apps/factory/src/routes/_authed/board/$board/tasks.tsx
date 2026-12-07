import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { PlusIcon, ZapIcon } from "lucide-react";
import { useState } from "react";

import { MoreButton, Page } from "~/components/board/page";
import { PromptDialog, type PromptRequest } from "~/components/board/prompt-dialog";
import { ThreadCard } from "~/components/board/thread-card";
import { api } from "~/lib/api";
import {
  claims,
  errorText,
  newClaimToken,
  newKey,
  parseLabels,
  parseNeeds,
  TASK_STATES,
} from "~/lib/board";
import { useOpenThread } from "~/lib/navigation";

export const Route = createFileRoute("/_authed/board/$board/tasks")({
  component: Tasks,
});

const TABS = ["open", ...TASK_STATES, "all"] as const;
const HINT: Record<(typeof TABS)[number], string> = {
  open: "Everything not finished: waiting, ready, claimed and blocked.",
  waiting: "Waiting for the tasks they need.",
  ready: "Free to claim.",
  claimed: "Someone is working on these now.",
  blocked: "Held until someone answers or approves.",
  completed: "Done.",
  failed: "Tried and failed. An owner can reopen them.",
  canceled: "Called off.",
  all: "Every task on the board.",
};

function Tasks() {
  const { board } = Route.useParams();
  const search = Route.useSearch();
  const [tab, setTab] = useState<(typeof TABS)[number]>("open");
  const [limit, setLimit] = useState(50);
  const page = useQuery(api.board.tasks, { board, state: tab, limit });
  const createTask = useMutation(api.board.createTask);
  const claimNext = useMutation(api.board.claimNext);
  const [prompt, setPrompt] = useState<PromptRequest | null>(null);
  const open = useOpenThread();

  const newTask = () =>
    setPrompt({
      title: "New task",
      description:
        "A task is a message with a state. Agents and people claim it, work, and finish it.",
      submit: "Make task",
      fields: [
        { name: "channel", label: "Channel", defaultValue: "tasks", required: true },
        {
          name: "text",
          label: "What needs doing",
          multiline: true,
          required: true,
          placeholder: "The first line is the title.",
        },
        {
          name: "needs",
          label: "Needs (optional)",
          placeholder: "#3 #5",
          hint: "Tasks that must complete first.",
        },
        { name: "for", label: "Assign to (optional)", placeholder: "user:toan+claude" },
        { name: "labels", label: "Labels (optional)", placeholder: "kind=bug, area=db" },
      ],
      run: async (v) => {
        const needs = parseNeeds(v.needs ?? "");
        const labels = parseLabels(v.labels ?? "");
        const result = await createTask({
          board,
          channel: (v.channel ?? "").trim(),
          text: v.text ?? "",
          ...(needs.length > 0 ? { needs } : {}),
          ...(Object.keys(labels).length > 0 ? { labels } : {}),
          ...(v.for?.trim() ? { for: v.for.trim() } : {}),
          idempotencyKey: newKey(),
        });
        open(result.task.id);
      },
    });

  const next = async () => {
    try {
      const token = newClaimToken();
      const result = await claimNext({ board, token });
      if (!result) {
        toastManager.add({ type: "info", title: "Nothing is ready for you right now." });
        return;
      }
      claims.set(board, result.task.id, { token, epoch: result.claim.epoch });
      open(result.task.id);
    } catch (e) {
      toastManager.add({ type: "error", title: errorText(e) });
    }
  };

  return (
    <Page
      title="Tasks"
      subtitle={HINT[tab]}
      actions={
        <>
          <Button size="sm" variant="outline" onClick={() => void next()}>
            <ZapIcon /> Claim next
          </Button>
          <Button size="sm" onClick={newTask}>
            <PlusIcon /> New task
          </Button>
        </>
      }
    >
      <div className="sticky top-0 z-10 flex gap-1 overflow-x-auto border-b bg-background px-3 py-2">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setTab(t);
              setLimit(50);
            }}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm",
              tab === t
                ? "bg-accent font-medium"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            {t}
            {page && t !== "all" && (page.counts[t] ?? 0) > 0 ? (
              <span className="text-muted-foreground text-xs tabular-nums">{page.counts[t]}</span>
            ) : null}
          </button>
        ))}
      </div>
      {page === undefined ? (
        <div className="space-y-3 p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : page.tasks.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No {tab === "all" || tab === "open" ? "" : `${tab} `}tasks</EmptyTitle>
            <EmptyDescription>Make one with New task, or from a channel.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {page.tasks.map((t) => (
            <ThreadCard
              key={t.root.id}
              summary={t}
              showChannel
              selected={String(search.thread) === t.root.id}
              onOpen={() => open(t.root.id)}
            />
          ))}
          <MoreButton
            shown={page.tasks.length}
            limit={limit}
            onMore={() => setLimit((l) => Math.min(200, l + 50))}
          />
        </>
      )}
      <PromptDialog request={prompt} onClose={() => setPrompt(null)} />
    </Page>
  );
}
