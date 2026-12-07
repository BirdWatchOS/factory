// The one dialog a task change opens when it needs words first: a result, a reason or an
// answer. Release has nothing to type, so it is a plain confirmation. Cmd/Ctrl+Enter sends.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Kbd, KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { type FormEvent, type KeyboardEvent, useId, useState } from "react";

import { ActorName } from "~/components/actor-name";
import { ConfirmDialog } from "~/components/confirm-dialog";
import type { TaskView } from "~/lib/board";

import { modKeyLabel } from "./mod-key";
import type { TaskActionId } from "./task-actions";

interface Ask {
  title: (id: string) => string;
  description: string;
  field: string;
  placeholder: string;
  required: boolean;
  submit: string;
  /** The button that closes without a change. "Back" where "Cancel" would read as the action. */
  dismiss?: string;
  destructive: boolean;
  /** The server's limit: 2,000 for reasons and results, 10,000 for an answer (a reply). */
  max: number;
}

const ASKS: Partial<Record<TaskActionId, Ask>> = {
  complete: {
    title: (id) => `Complete #${id}`,
    description: "It is marked done, and tasks that need it can start.",
    field: "Result (optional)",
    placeholder: "A pull request link or a short note",
    required: false,
    submit: "Complete task",
    destructive: false,
    max: 2000,
  },
  pause: {
    title: (id) => `Ask for input on #${id}`,
    description: "Your claim ends, and the task waits until its owner answers.",
    field: "What do you need?",
    placeholder: "The question for the owner",
    required: true,
    submit: "Ask and pause",
    destructive: false,
    max: 2000,
  },
  hold: {
    title: (id) => `Put #${id} on hold`,
    description: "Nobody can claim it until it comes off hold.",
    field: "Why hold it?",
    placeholder: "The reason, for whoever picks it up next",
    required: true,
    submit: "Put on hold",
    destructive: false,
    max: 2000,
  },
  answer: {
    title: (id) => `Answer #${id}`,
    description: "Your answer is posted in the thread, and the task can be claimed again.",
    field: "Your answer",
    placeholder: "Write your answer",
    required: true,
    submit: "Answer and unblock",
    destructive: false,
    max: 10_000,
  },
  reject: {
    title: (id) => `Reject #${id}?`,
    description: "The task is canceled. Say why, so whoever asked knows.",
    field: "Why not?",
    placeholder: "The reason",
    required: true,
    submit: "Reject",
    destructive: true,
    max: 2000,
  },
  fail: {
    title: (id) => `Fail #${id}?`,
    description: "Your claim ends and the task is marked failed. Its owner can reopen it.",
    field: "What went wrong?",
    placeholder: "What you tried and what stopped you",
    required: true,
    submit: "Fail task",
    destructive: true,
    max: 2000,
  },
  cancel: {
    title: (id) => `Cancel #${id}?`,
    description: "Nobody can work on it any more, and this cannot be undone.",
    field: "Why cancel it?",
    placeholder: "The reason",
    required: true,
    submit: "Cancel task",
    dismiss: "Back",
    destructive: true,
    max: 2000,
  },
};

export function TaskActionDialog({
  action,
  id,
  hold,
  onClose,
  onSubmit,
}: {
  /** The change asking for input, or null when closed. */
  action: TaskActionId | null;
  /** The task's message number. */
  id: string;
  /** The task's hold, quoted when answering it. */
  hold: TaskView["hold"];
  onClose: () => void;
  /** Sends the change. It shows at once, so the dialog closes straight away. */
  onSubmit: (value: string) => void;
}) {
  if (action === "release") {
    return (
      <ConfirmDialog
        confirmLabel="Release"
        description="Your claim ends and the task is ready again for anyone allowed to take it."
        onConfirm={() => onSubmit("")}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        open
        title={`Release #${id}?`}
      />
    );
  }
  const ask = action ? ASKS[action] : undefined;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={ask !== undefined}
    >
      {ask && action ? (
        <AskForm
          ask={ask}
          hold={action === "answer" ? hold : null}
          id={id}
          key={action}
          onSubmit={onSubmit}
        />
      ) : null}
    </Dialog>
  );
}

function AskForm({
  ask,
  id,
  hold,
  onSubmit,
}: {
  ask: Ask;
  id: string;
  hold: TaskView["hold"];
  onSubmit: (value: string) => void;
}) {
  const fieldId = useId();
  const countId = `${fieldId}-count`;
  const [value, setValue] = useState("");
  const trimmed = value.trim();
  const tooLong = value.length > ask.max;
  const ready = (!ask.required || trimmed.length > 0) && !tooLong;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (ready) onSubmit(trimmed);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <DialogPopup className="max-w-md">
      <form className="contents" onSubmit={submit}>
        <DialogHeader>
          <DialogTitle>{ask.title(id)}</DialogTitle>
          <DialogDescription>{ask.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3">
          {hold ? (
            <blockquote className="rounded-lg border border-warning/32 bg-warning-surface px-3 py-2 text-sm text-warning-foreground">
              <p className="whitespace-pre-wrap break-words">{hold.reason}</p>
              <footer className="mt-1 text-warning-foreground/80 text-xs">
                Asked by <ActorName actor={hold.by} className="text-current" />
              </footer>
            </blockquote>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={fieldId}>{ask.field}</Label>
            <Textarea
              aria-describedby={tooLong ? countId : undefined}
              aria-invalid={tooLong || undefined}
              autoFocus
              id={fieldId}
              onChange={(event) => setValue(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={ask.placeholder}
              required={ask.required}
              rows={3}
              value={value}
            />
            {value.length > ask.max * 0.9 ? (
              <p
                className={cn(
                  "text-end text-xs tabular-nums",
                  tooLong ? "text-destructive-foreground" : "text-muted-foreground",
                )}
                id={countId}
              >
                {value.length.toLocaleString("en-US")} / {ask.max.toLocaleString("en-US")}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>
            {ask.dismiss ?? "Cancel"}
          </DialogClose>
          <Button
            disabled={!ready}
            type="submit"
            variant={ask.destructive ? "destructive" : "default"}
          >
            {ask.submit}
            <KbdGroup className="ms-1 hidden sm:inline-flex">
              <Kbd className="bg-white/15 text-current">{modKeyLabel()}</Kbd>
              <Kbd className="bg-white/15 text-current">↵</Kbd>
            </KbdGroup>
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
