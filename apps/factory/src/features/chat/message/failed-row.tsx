// A send the server refused or never got (offline, an error). It stays after the list, even
// across navigation, until it is retried or discarded: "Not sent · Retry · Edit · Discard".
// The composer keeps the failed sends (useFailedSends); this file only shows them. A send with
// files lists their names under its text.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { CircleAlertIcon, PaperclipIcon } from "lucide-react";

import { Avatar } from "~/components/avatar";
import { MessageText } from "~/components/message-text";
import type { FailedSend } from "~/features/chat/composer";

/** The row's accessible name: "Not sent: <text or file names>". */
export function failedLabel(send: Pick<FailedSend, "text" | "files">): string {
  const text = send.text.trim().slice(0, 140);
  return `Not sent: ${text || send.files.map((file) => file.name).join(", ")}`;
}

export function FailedRow({
  send,
  actor,
  className,
}: {
  send: FailedSend;
  /** The reader, who wrote it. */
  actor: string;
  className?: string;
}) {
  return (
    <div
      aria-label={failedLabel(send)}
      className={cn("flex gap-2.5 rounded-lg px-2 py-1", className)}
      role="article"
    >
      <div className="w-8 shrink-0">
        <Avatar actor={actor} className="mt-0.5 opacity-60" size="md" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="opacity-60">
          {send.text ? (
            <MessageText className="chat-markdown text-foreground/90" me={actor} text={send.text} />
          ) : null}
          {send.files.length > 0 ? (
            <ul
              aria-label="Files"
              className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground"
            >
              {send.files.map((file) => (
                <li className="inline-flex min-w-0 items-center gap-1" key={file.id}>
                  <PaperclipIcon aria-hidden="true" className="size-3 shrink-0" />
                  <span className="truncate">{file.name}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1 text-destructive-foreground text-xs">
          <SharedTooltipTrigger
            label={send.error || "The board did not get this message."}
            render={<span className="inline-flex items-center gap-1 font-medium" role="status" />}
          >
            <CircleAlertIcon aria-hidden="true" className="size-3.5" />
            Not sent
          </SharedTooltipTrigger>
          <span aria-hidden="true">·</span>
          <Button onClick={send.retry} size="xs" type="button" variant="ghost">
            Retry
          </Button>
          <span aria-hidden="true">·</span>
          <Button onClick={send.edit} size="xs" type="button" variant="ghost">
            Edit
          </Button>
          <span aria-hidden="true">·</span>
          <Button onClick={send.discard} size="xs" type="button" variant="ghost">
            Discard
          </Button>
        </div>
      </div>
    </div>
  );
}
