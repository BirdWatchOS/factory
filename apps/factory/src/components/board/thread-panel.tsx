// The right-hand panel: one thread, with a task header first when the thread is a task.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "~/lib/api";
import {
  claims,
  errorCode,
  errorText,
  type Me,
  newClaimToken,
  useHeldClaim,
  newKey,
  parseNeeds,
  type Thread,
} from "~/lib/board";

import { ActorName, Countdown, StateBadge, TimeAgo } from "./bits";
import { Composer } from "./composer";
import { MessageRow } from "./message-row";
import { PromptDialog, type PromptRequest } from "./prompt-dialog";

export function ThreadPanel({
  board,
  id,
  highlight,
  me,
  onClose,
}: {
  board: string;
  id: string;
  highlight?: string;
  me: Me;
  onClose: () => void;
}) {
  const thread = useQuery(api.board.thread, { board, id });
  const [prompt, setPrompt] = useState<PromptRequest | null>(null);

  useEffect(() => {
    if (!thread || !highlight) return;
    document.getElementById(`m${highlight}`)?.scrollIntoView({ block: "center" });
  }, [thread, highlight]);

  return (
    <aside className="flex h-full w-full min-w-0 flex-col border-s bg-background lg:w-[480px] lg:shrink-0">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="font-mono font-medium">#{thread?.root.id ?? id}</span>
          {thread ? (
            <Link
              to="/board/$board/c/$"
              params={{ board, _splat: thread.root.channel }}
              className="truncate font-mono text-muted-foreground hover:text-foreground"
            >
              {thread.root.channel}
            </Link>
          ) : null}
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      {thread === undefined ? (
        <div className="space-y-3 p-4">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : thread === null ? (
        <p className="p-6 text-muted-foreground text-sm">Not found.</p>
      ) : (
        <ThreadBody
          board={board}
          thread={thread}
          me={me}
          highlight={highlight}
          onPrompt={setPrompt}
        />
      )}
      <PromptDialog request={prompt} onClose={() => setPrompt(null)} />
    </aside>
  );
}

function ThreadBody({
  board,
  thread,
  me,
  highlight,
  onPrompt,
}: {
  board: string;
  thread: Thread;
  me: Me;
  highlight?: string;
  onPrompt: (r: PromptRequest) => void;
}) {
  const post = useMutation(api.board.post);
  // A reply goes "after" the newest message on screen. If one arrived that the screen had not
  // shown yet, the board refuses with newer_message; the new message is then on screen, and
  // sending again goes through.
  const newest = thread.replies.at(-1)?.id ?? thread.root.id;
  const [stale, setStale] = useState(false);
  const rights = {
    post: thread.rights.post,
    react: thread.rights.react,
    label: thread.rights.label,
    manage: thread.rights.manage,
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {thread.root.task ? (
          <TaskHeader board={board} thread={thread} me={me} onPrompt={onPrompt} />
        ) : null}
        <div className="py-2">
          <MessageRow
            message={thread.root}
            me={me}
            rights={rights}
            onPrompt={onPrompt}
            highlighted={highlight === thread.root.id}
          />
          {thread.replies.length > 0 ? (
            <div className="my-1 flex items-center gap-2 px-4 text-muted-foreground text-xs">
              <span className="h-px flex-1 bg-border" />
              {thread.replies.length} {thread.replies.length === 1 ? "reply" : "replies"}
              <span className="h-px flex-1 bg-border" />
            </div>
          ) : null}
          {thread.replies.map((m) => (
            <MessageRow
              key={m.id}
              message={m}
              me={me}
              rights={rights}
              onPrompt={onPrompt}
              highlighted={highlight === m.id}
            />
          ))}
        </div>
      </div>
      {thread.rights.post ? (
        <div className="shrink-0 border-t p-3">
          <Composer
            placeholder={`Reply to #${thread.root.id}`}
            banner={
              stale ? (
                <p className="rounded-md bg-warning-surface px-3 py-2 text-warning-foreground text-xs">
                  A new reply arrived. Read it, then send again.
                </p>
              ) : null
            }
            onSend={async (text) => {
              try {
                await post({
                  board,
                  re: thread.root.id,
                  text,
                  after: newest,
                  idempotencyKey: newKey(),
                });
                setStale(false);
              } catch (e) {
                if (errorCode(e) === "newer_message") setStale(true);
                throw e;
              }
            }}
          />
        </div>
      ) : null}
    </>
  );
}

function TaskHeader({
  board,
  thread,
  me,
  onPrompt,
}: {
  board: string;
  thread: Thread;
  me: Me;
  onPrompt: (r: PromptRequest) => void;
}) {
  const task = thread.root.task!;
  const id = thread.root.id;
  const m = {
    claim: useMutation(api.board.claim),
    renew: useMutation(api.board.renew),
    release: useMutation(api.board.release),
    complete: useMutation(api.board.complete),
    fail: useMutation(api.board.fail),
    block: useMutation(api.board.block),
    unblock: useMutation(api.board.unblock),
    reopen: useMutation(api.board.reopen),
    assign: useMutation(api.board.assign),
    needs: useMutation(api.board.needs),
    cancel: useMutation(api.board.cancel),
    post: useMutation(api.board.post),
  };
  const owner = thread.rights.owner;
  const held = useHeldClaim(board, id);
  const mine = Boolean(
    task.claim && held && task.claim.actor === me.actor && held.epoch === task.claim.epoch,
  );
  const proof = held ? { epoch: held.epoch, token: held.token } : null;
  const canClaim =
    thread.rights.label && task.state === "ready" && (task.for === null || task.for === me.actor);
  const kind = task.hold?.kind ?? null;
  const base = { board, id };

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      toastManager.add({ type: "error", title: errorText(e) });
    }
  };

  const ask = (
    title: string,
    field: string,
    submit: string,
    go: (value: string) => Promise<unknown>,
    opts: {
      description?: string;
      required?: boolean;
      destructive?: boolean;
      hint?: string;
      defaultValue?: string;
    } = {},
  ) =>
    onPrompt({
      title,
      submit,
      ...(opts.description ? { description: opts.description } : {}),
      ...(opts.destructive ? { destructive: true } : {}),
      fields: [
        {
          name: "value",
          label: field,
          multiline: true,
          required: opts.required ?? true,
          ...(opts.hint ? { hint: opts.hint } : {}),
          ...(opts.defaultValue !== undefined ? { defaultValue: opts.defaultValue } : {}),
        },
      ],
      run: ({ value }) => go(value ?? ""),
    });

  const actions: Array<{
    label: string;
    onClick: () => void;
    variant?: "default" | "outline" | "ghost" | "destructive";
  }> = [];
  if (mine && proof) {
    actions.push(
      {
        label: "Complete",
        onClick: () =>
          ask(
            "Complete #" + id,
            "Result (optional), such as a PR link",
            "Complete",
            async (result) => {
              await m.complete({ ...base, ...proof, ...(result.trim() ? { result } : {}) });
              claims.clear(board, id);
            },
            { required: false },
          ),
      },
      {
        label: "Renew",
        variant: "outline",
        onClick: () => void run(() => m.renew({ ...base, ...proof })),
      },
      {
        label: "Release",
        variant: "outline",
        onClick: () =>
          void run(async () => {
            await m.release({ ...base, ...proof });
            claims.clear(board, id);
          }),
      },
      {
        label: "Block",
        variant: "outline",
        onClick: () =>
          ask("Block #" + id, "What do you need?", "Block", async (reason) => {
            await m.block({ ...base, ...proof, reason, kind: "needs_input" });
            claims.clear(board, id);
          }),
      },
      {
        label: "Fail",
        variant: "destructive",
        onClick: () =>
          ask(
            "Fail #" + id,
            "Why did it fail?",
            "Fail",
            async (reason) => {
              await m.fail({ ...base, ...proof, reason });
              claims.clear(board, id);
            },
            { destructive: true },
          ),
      },
    );
  }
  if (canClaim) {
    actions.push({
      label: "Claim",
      onClick: () =>
        void run(async () => {
          const token = newClaimToken();
          const res = await m.claim({ ...base, token });
          claims.set(board, id, { token, epoch: res.claim.epoch });
        }),
    });
  }
  if (owner && task.state === "blocked") {
    if (kind === "awaiting_approval") {
      actions.push(
        { label: "Approve", onClick: () => void run(() => m.unblock(base)) },
        {
          label: "Reject",
          variant: "destructive",
          onClick: () =>
            ask("Reject #" + id, "Why not?", "Reject", (reason) => m.cancel({ ...base, reason }), {
              destructive: true,
            }),
        },
      );
    } else {
      if (kind === "needs_input" && thread.rights.post) {
        actions.push({
          label: "Answer and unblock",
          onClick: () =>
            ask(
              "Answer #" + id,
              task.hold?.reason ?? "Your answer",
              "Answer and unblock",
              async (text) => {
                await m.post({ board, re: id, text, idempotencyKey: newKey() });
                await m.unblock(base);
              },
            ),
        });
      }
      actions.push({
        label: "Unblock",
        variant: kind === "needs_input" ? "outline" : "default",
        onClick: () => void run(() => m.unblock(base)),
      });
    }
  }
  if (owner && (task.state === "waiting" || task.state === "ready")) {
    actions.push({
      label: "Block",
      variant: "outline",
      onClick: () =>
        ask("Hold #" + id, "Why hold it?", "Block", (reason) => m.block({ ...base, reason })),
    });
  }
  if (owner && task.state === "failed") {
    actions.push({ label: "Reopen", onClick: () => void run(() => m.reopen(base)) });
  }
  if (owner && ["waiting", "ready", "blocked"].includes(task.state)) {
    actions.push({
      label: "Change needs",
      variant: "outline",
      onClick: () =>
        ask(
          "Needs of #" + id,
          "Tasks it waits for",
          "Save needs",
          (value) => m.needs({ ...base, needs: parseNeeds(value) }),
          {
            required: false,
            hint: "Task IDs such as #3 #5. Leave empty for none.",
            defaultValue: task.needs.map((n) => `#${n}`).join(" "),
          },
        ),
    });
  }
  if (owner && ["waiting", "ready", "claimed", "blocked"].includes(task.state)) {
    actions.push({
      label: "Assign",
      variant: "outline",
      onClick: () =>
        ask(
          "Assign #" + id,
          "Assign to",
          "Assign",
          (value) => m.assign({ ...base, for: value.trim() || null }),
          {
            required: false,
            hint: `One of your actors, such as ${me.principal} or ${me.principal}+claude. Empty means anyone allowed.`,
            defaultValue: task.for ?? "",
          },
        ),
    });
  }
  if (
    owner &&
    ["waiting", "ready", "claimed", "blocked", "failed"].includes(task.state) &&
    kind !== "awaiting_approval"
  ) {
    actions.push({
      label: "Cancel task",
      variant: "ghost",
      onClick: () =>
        ask(
          "Cancel #" + id,
          "Why cancel it?",
          "Cancel task",
          (reason) => m.cancel({ ...base, reason }),
          { destructive: true },
        ),
    });
  }

  return (
    <section className="space-y-3 border-b bg-sidebar/60 px-4 py-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StateBadge state={task.state} />
        {task.hold && task.state === "blocked" ? (
          <span className="font-mono text-muted-foreground text-xs">
            {task.hold.kind ?? "held"}
          </span>
        ) : null}
        <span className="text-muted-foreground text-xs">
          owner <ActorName actor={task.owner} className="font-normal" />
        </span>
        {task.for ? (
          <span className="text-muted-foreground text-xs">
            for <ActorName actor={task.for} className="font-normal" />
          </span>
        ) : null}
      </div>
      {task.claim ? (
        <p className="text-sm">
          Claimed by <ActorName actor={task.claim.actor} /> · <Countdown until={task.claim.until} />
          {mine ? <span className="text-muted-foreground"> (this tab holds the claim)</span> : null}
        </p>
      ) : null}
      {task.state === "blocked" && task.hold ? (
        <div className="rounded-lg border border-destructive/20 bg-error-surface px-3 py-2 text-sm">
          <p className="font-medium">{task.hold.reason}</p>
          <p className="text-muted-foreground text-xs">
            held by <ActorName actor={task.hold.by} className="font-normal" /> ·{" "}
            <TimeAgo at={task.hold.at} />
          </p>
        </div>
      ) : null}
      {task.state === "completed" && task.result ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Result:</span> {task.result}
        </p>
      ) : null}
      {(task.state === "failed" || task.state === "canceled") && task.reason ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Reason:</span> {task.reason}
        </p>
      ) : null}
      {thread.needs.length > 0 || thread.dependents.length > 0 ? (
        <div className="space-y-1 text-xs">
          {thread.needs.length > 0 ? (
            <TaskRefs board={board} label="Needs" refs={thread.needs} />
          ) : null}
          {thread.dependents.length > 0 ? (
            <TaskRefs board={board} label="Needed by" refs={thread.dependents} />
          ) : null}
        </div>
      ) : null}
      {actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <Button key={a.label} size="sm" variant={a.variant ?? "default"} onClick={a.onClick}>
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function TaskRefs({ board, label, refs }: { board: string; label: string; refs: Thread["needs"] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-muted-foreground">{label}</span>
      {refs.map((r) => (
        <Link
          key={r.id}
          to="/board/$board/c/$"
          params={{ board, _splat: r.channel }}
          search={{ thread: Number(r.id) }}
          className="inline-flex items-center gap-1.5 hover:underline"
        >
          <span className="font-mono">#{r.id}</span>
          <span className="max-w-48 truncate">{r.title}</span>
          <StateBadge state={r.state} />
        </Link>
      ))}
    </div>
  );
}
