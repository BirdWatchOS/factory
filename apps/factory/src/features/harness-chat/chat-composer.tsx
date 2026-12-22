// The chat's composer: a plain text box in the board's composer card. Enter sends, Shift+Enter
// starts a new line. While a chat turn runs the send button becomes Stop; you can keep typing,
// and the message sends once the chat turn is over.
// After features/chat/composer/composer.tsx (ComposerCard) and t3code@cba2f06
// apps/web/src/components/chat/ComposerPrimaryActions.tsx (the stop button).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { ComposerPromptLengthValidation } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerPromptLengthValidation";
import {
  composerMainSurfaceClassName,
  ComposerSurface,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerSurface";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { SendButton } from "~/features/chat/composer/send-button";
import { newVersion } from "~/lib/new-version";

import { MAX_MESSAGE_LENGTH } from "./api";

const TEXTAREA_CLASS =
  "-m-1 block max-h-[max(36px,calc(40vh-4rem))] min-h-7 w-[calc(100%+0.5rem)] resize-none overflow-y-auto bg-transparent p-1 text-sm leading-5 text-foreground field-sizing-content wrap-break-word placeholder:text-placeholder focus:outline-none max-sm:pointer-coarse:text-base";

function StopButton({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  return (
    <SharedTooltipTrigger
      label={stopping ? "Stopping…" : "Stop the chat turn"}
      render={
        <button
          aria-label={stopping ? "Stopping" : "Stop the chat turn"}
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-destructive/90 text-white shadow-xs shadow-destructive/24 inset-shadow-control-highlight transition-colors duration-150 hover:bg-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:inset-shadow-control-pressed active:shadow-none disabled:cursor-default disabled:opacity-64 disabled:hover:bg-destructive/90 sm:size-8 [&_svg]:pointer-events-none"
          disabled={stopping}
          onClick={onStop}
          type="button"
        />
      }
    >
      <svg aria-hidden="true" fill="currentColor" height="12" viewBox="0 0 12 12" width="12">
        <rect height="8" rx="1.5" width="8" x="2" y="2" />
      </svg>
    </SharedTooltipTrigger>
  );
}

export function ChatComposer({
  onSend,
  onStop,
  working,
  stopping = false,
  sending = false,
  error = null,
  placeholder,
  autoFocus = false,
  initialText = "",
  settings = null,
}: {
  /** Sends the text. Resolves false when it failed; the text then comes back into the box. */
  onSend: (text: string) => Promise<boolean>;
  /** Shown as the Stop button while `working`. */
  onStop?: () => void;
  /** A chat turn runs: sending waits, and Stop shows when `onStop` is given. */
  working: boolean;
  stopping?: boolean;
  /** A send is on its way. */
  sending?: boolean;
  /** Shown under the text, such as a send that failed. */
  error?: string | null;
  placeholder: string;
  /** Focus on mount, except on touch screens, where it would open the keyboard. */
  autoFocus?: boolean;
  /** The text the box starts with, such as a first message whose chat turn did not start. */
  initialText?: string;
  /** The chat's settings, shown in the footer after the harness's name. */
  settings?: ReactNode;
}) {
  const [text, setText] = useState(initialText);
  const box = useRef<HTMLTextAreaElement>(null);
  const tooLong = text.length > MAX_MESSAGE_LENGTH;
  const canSend = text.trim() !== "" && !tooLong && !working && !sending;

  useEffect(() => {
    if (autoFocus && !window.matchMedia("(pointer: coarse)").matches) box.current?.focus();
  }, [autoFocus]);

  const submit = () => {
    if (!canSend) return;
    const sent = text;
    // Until the send is answered, its text is only in memory: an out-of-date tab must not reload
    // (lib/new-version.ts). A failed send's text is back in the box before the hold ends.
    const release = newVersion.hold();
    setText("");
    void onSend(sent.trim())
      .then((ok) => {
        if (!ok) flushSync(() => setText((current) => (current === "" ? sent : current)));
      })
      .finally(release);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  const validation = tooLong
    ? `Messages can be at most ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters (${text.length.toLocaleString("en-US")} now).`
    : error;

  return (
    <ComposerSurface.Shell className="group/composer">
      <ComposerSurface.Host>
        <form
          className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
          data-chat-composer-form="true"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="relative">
            <div className={composerMainSurfaceClassName()} data-chat-composer-main-surface="true">
              <div className="rounded-2xl" data-chat-composer-surface="true">
                <div className="relative px-4 pt-3 pb-2" data-chat-composer-body="true">
                  <textarea
                    aria-invalid={tooLong || undefined}
                    aria-label={placeholder}
                    className={TEXTAREA_CLASS}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder={placeholder}
                    ref={box}
                    rows={1}
                    value={text}
                  />
                </div>
                <ComposerPromptLengthValidation message={validation ?? null} />
                <div
                  className="relative flex min-w-0 flex-wrap items-center gap-1 overflow-visible px-2 pb-2"
                  data-chat-composer-footer="true"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-0.5 px-1.5">
                    <span
                      className={cn(
                        "truncate text-xs text-muted-foreground",
                        working && "max-sm:hidden",
                      )}
                    >
                      Claude Code
                    </span>
                    {settings}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {working && onStop ? (
                      <StopButton onStop={onStop} stopping={stopping} />
                    ) : (
                      <SendButton disabled={!canSend} />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </form>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}
