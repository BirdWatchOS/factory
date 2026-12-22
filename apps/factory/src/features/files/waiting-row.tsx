// A waiting send in its thread: the pending row's look (dimmed text), its files as the upload
// tray's chips with live progress, and where it stands. While its files upload: "Uploading 2
// files…" (or "Waiting for connection") with Cancel. Behind an earlier send from the same box:
// "Waiting for the message above to upload" with Send now and Cancel. When a file failed: "Not
// sent: report.pdf failed to upload" with Retry, Edit and Discard. Its React key is the message's
// idempotency key, which the pending row and the stored row keep, so the thread swaps it for the
// pending row in place.
//
// Its status is not a live region: the uploads' one live region says what matters ("report.pdf
// failed to upload", "Message sent"). A button that goes away with its press moves focus on: Send
// now and Discard to the message box, Retry to the row.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { CircleAlertIcon } from "lucide-react";
import { useRef } from "react";

import { ActorName } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { MessageText } from "~/components/message-text";
import { focusComposer } from "~/features/chat/composer/focus-registry";
import { PENDING_BODY_CLASS } from "~/features/chat/message/pending-row";

import { AttachmentTray } from "./attachment-tray";
import { inFlight, type UploadItem, uploadingLabel, useUploads } from "./upload-store";
import {
  failedSendText,
  sendTray,
  useWaitingPhase,
  type WaitingPhase,
  type WaitingSend,
  waitingSends,
} from "./waiting-sends";

export const BEHIND_TEXT = "Waiting for the message above to upload";

/** What the row says where the time goes. */
export function waitingStatus(
  phase: WaitingPhase,
  items: readonly Pick<UploadItem, "status" | "name">[],
): string {
  switch (phase) {
    case "uploading":
      return uploadingLabel(items.filter(inFlight).length);
    case "offline":
      return "Waiting for connection";
    case "behind":
      return BEHIND_TEXT;
    case "failed":
      return failedSendText(items.filter((item) => item.status === "failed"));
    case "due":
    case "sending":
      return "Sending…";
  }
}

/** The row's accessible name: "Waiting to send: <text or file names>", or "Not sent: …". */
export function waitingLabel(
  send: Pick<WaitingSend, "text" | "files">,
  phase: WaitingPhase,
): string {
  const text = send.text.trim().slice(0, 140);
  const what = text || send.files.map((file) => file.name).join(", ");
  return `${phase === "failed" ? "Not sent" : "Waiting to send"}: ${what}`;
}

export function WaitingRow({
  send,
  actor,
  onPutBack,
  className,
}: {
  send: WaitingSend;
  /** The reader, who wrote it. */
  actor: string;
  /** Cancel and Edit: its text and files go back into its message box. */
  onPutBack: (key: string) => void;
  className?: string;
}) {
  const items = useUploads(sendTray(send.key));
  const phase = useWaitingPhase(send.key) ?? "sending";
  const failed = phase === "failed";
  const status = waitingStatus(phase, items);
  const canRetry = items.some((item) => item.status === "failed" && item.retryable);
  const rowRef = useRef<HTMLDivElement>(null);
  return (
    <div
      aria-label={waitingLabel(send, phase)}
      className={cn("flex gap-2.5 rounded-lg px-2 py-1 outline-none", className)}
      data-waiting-send=""
      ref={rowRef}
      role="article"
      tabIndex={-1}
    >
      <div className="w-8 shrink-0">
        <Avatar actor={actor} className={cn("mt-0.5", failed && "opacity-60")} size="md" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2 leading-tight">
          <ActorName actor={actor} className="text-sm leading-5 font-semibold" />
          <span
            className={cn(
              "inline-flex min-w-0 items-center gap-1 text-2xs",
              failed ? "font-medium text-destructive-foreground" : "text-muted-foreground",
            )}
          >
            {failed ? <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" /> : null}
            <span className="truncate">{status}</span>
          </span>
        </div>
        <div className={cn("text-sm", failed ? "opacity-60" : PENDING_BODY_CLASS)}>
          {send.text ? (
            <MessageText
              className="chat-markdown text-sm leading-5 text-foreground/90"
              me={actor}
              text={send.text}
            />
          ) : null}
        </div>
        <AttachmentTray className="mt-0.5" composer={sendTray(send.key)} readOnly />
        {phase === "due" || phase === "sending" ? null : (
          <div className="flex flex-wrap items-center gap-1 text-xs">
            {failed ? (
              <>
                {canRetry ? (
                  <Button
                    onClick={() => {
                      waitingSends.retry(send.key);
                      rowRef.current?.focus();
                    }}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    Retry
                  </Button>
                ) : null}
                <Button onClick={() => onPutBack(send.key)} size="xs" type="button" variant="ghost">
                  Edit
                </Button>
                <Button
                  onClick={() => {
                    waitingSends.discard(send.key);
                    focusComposer(send.composer);
                  }}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  Discard
                </Button>
              </>
            ) : (
              <>
                {phase === "behind" ? (
                  <Button
                    onClick={() => {
                      waitingSends.sendNow(send.key);
                      focusComposer(send.composer);
                    }}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    Send now
                  </Button>
                ) : null}
                <Button onClick={() => onPutBack(send.key)} size="xs" type="button" variant="ghost">
                  Cancel
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
