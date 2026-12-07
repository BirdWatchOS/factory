// One message: author, time, text, labels and reactions, with actions on hover.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { useMutation } from "convex/react";
import { LinkIcon, PencilIcon, ReplyIcon, TagIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { api } from "~/lib/api";
import { errorText, type Me, type MessageView, parseLabels } from "~/lib/board";

import { ActorName, Avatar, LabelChips, MessageText, TimeAgo } from "./bits";
import type { PromptRequest } from "./prompt-dialog";

const QUICK = [
  { emoji: "👀", name: "eyes" },
  { emoji: "✅", name: "check_mark_button" },
  { emoji: "👍", name: "thumbs_up" },
  { emoji: "🎉", name: "party_popper" },
];
const SHOW: Record<string, string> = Object.fromEntries(QUICK.map((q) => [q.name, q.emoji]));

export interface Rights {
  post: boolean;
  react: boolean;
  label: boolean;
  manage: boolean;
}

export function MessageRow({
  message,
  me,
  rights,
  highlighted,
  onReply,
  onPrompt,
}: {
  message: MessageView;
  me: Me;
  rights: Rights;
  highlighted?: boolean;
  onReply?: () => void;
  onPrompt: (request: PromptRequest) => void;
}) {
  const react = useMutation(api.board.react);
  const edit = useMutation(api.board.edit);
  const remove = useMutation(api.board.remove);
  const setLabels = useMutation(api.board.labels);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.text);
  const own = message.author.actor === me.actor || message.author.principal === me.principal;
  const args = { board: message.board, id: message.id };

  const toggle = async (emoji: string, mine: boolean) => {
    try {
      await react({ ...args, emoji, remove: mine });
    } catch (e) {
      toastManager.add({ type: "error", title: errorText(e) });
    }
  };

  if (message.deleted) {
    return (
      <div
        id={`m${message.id}`}
        className="flex gap-3 px-4 py-2 text-muted-foreground text-sm italic"
      >
        <span className="font-mono not-italic">#{message.id}</span> This message was deleted.
      </div>
    );
  }

  return (
    <div
      id={`m${message.id}`}
      className={cn(
        "group relative flex gap-3 px-4 py-2.5 hover:bg-accent/40",
        highlighted && "bg-warning-surface/60",
      )}
    >
      <Avatar actor={message.author.actor} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <ActorName actor={message.author.actor} />
          <span className="font-mono text-muted-foreground text-xs">#{message.id}</span>
          <span className="text-xs">
            <TimeAgo at={message.createdAt} />
          </span>
          {message.editedAt ? <span className="text-muted-foreground text-xs">edited</span> : null}
        </div>
        {editing ? (
          <div className="mt-1 space-y-2">
            <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await edit({ ...args, text: draft, revision: message.revision });
                    setEditing(false);
                  } catch (e) {
                    toastManager.add({ type: "error", title: errorText(e) });
                  }
                }}
              >
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <MessageText text={message.text} />
        )}
        {Object.keys(message.labels).some((k) => !k.startsWith("board.")) ||
        Object.keys(message.reactions).length > 0 ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <LabelChips labels={message.labels} />
            {Object.entries(message.reactions).map(([name, actors]) => {
              const mine = actors.includes(me.actor);
              return (
                <button
                  key={name}
                  type="button"
                  disabled={!rights.react}
                  onClick={() => void toggle(name, mine)}
                  title={actors.join(", ")}
                  className={cn(
                    "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs",
                    mine ? "border-info/40 bg-info/10" : "bg-background hover:bg-accent",
                  )}
                >
                  <span>{SHOW[name] ?? `:${name}:`}</span>
                  <span className="tabular-nums">{actors.length}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <div className="absolute end-3 -top-3 hidden items-center gap-0.5 rounded-lg border bg-popover p-0.5 shadow-sm group-hover:flex group-focus-within:flex">
        {rights.react
          ? QUICK.map((q) => (
              <Button
                key={q.name}
                size="icon-xs"
                variant="ghost"
                aria-label={`React ${q.name}`}
                title={q.name}
                onClick={() =>
                  void toggle(q.name, (message.reactions[q.name] ?? []).includes(me.actor))
                }
              >
                <span className="text-sm">{q.emoji}</span>
              </Button>
            ))
          : null}
        {onReply && rights.post ? (
          <Button size="icon-xs" variant="ghost" aria-label="Reply" title="Reply" onClick={onReply}>
            <ReplyIcon />
          </Button>
        ) : null}
        {rights.label ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Labels"
            title="Labels"
            onClick={() =>
              onPrompt({
                title: `Labels on #${message.id}`,
                description:
                  "Write key=value pairs, separated by commas. Clear a key by leaving it out.",
                submit: "Save labels",
                fields: [
                  {
                    name: "labels",
                    label: "Labels",
                    placeholder: "kind=bug, area=db",
                    defaultValue: Object.entries(message.labels)
                      .filter(([k]) => !k.startsWith("board."))
                      .map(([k, v]) => `${k}=${v}`)
                      .join(", "),
                  },
                ],
                run: async ({ labels }) => {
                  const next = parseLabels(labels ?? "");
                  const unset = Object.keys(message.labels).filter(
                    (k) => !k.startsWith("board.") && !(k in next),
                  );
                  await setLabels({ ...args, set: next, unset });
                },
              })
            }
          >
            <TagIcon />
          </Button>
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Copy link"
          title="Copy link"
          onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.set("thread", message.re ?? message.id);
            if (message.re) url.searchParams.set("message", message.id);
            void navigator.clipboard.writeText(url.toString());
            toastManager.add({ type: "success", title: "Link copied" });
          }}
        >
          <LinkIcon />
        </Button>
        {own ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Edit"
            title="Edit"
            onClick={() => {
              setDraft(message.text);
              setEditing(true);
            }}
          >
            <PencilIcon />
          </Button>
        ) : null}
        {own || rights.manage ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Delete"
            title="Delete"
            onClick={() =>
              onPrompt({
                title: `Delete #${message.id}?`,
                description:
                  message.re === null && message.task
                    ? "This also cancels the task. Replies stay."
                    : "The text, labels and reactions go. Replies stay.",
                submit: "Delete",
                destructive: true,
                fields: [],
                run: async () => {
                  await remove({ ...args, revision: message.revision });
                },
              })
            }
          >
            <Trash2Icon />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
