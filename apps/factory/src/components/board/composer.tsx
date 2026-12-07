// The message box: Enter sends, Shift+Enter adds a line. The draft stays on an error.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { SendIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";

import { errorText } from "~/lib/board";

export interface ComposerProps {
  placeholder: string;
  /** Sends the text. Throw to keep the draft and show the error. */
  onSend: (text: string) => Promise<void>;
  /** Extra controls next to the send button. */
  extra?: ReactNode;
  banner?: ReactNode;
  disabled?: boolean;
  autoFocus?: boolean;
  submitLabel?: string;
}

export function Composer({
  placeholder,
  onSend,
  extra,
  banner,
  disabled,
  autoFocus,
  submitLabel = "Send",
}: ComposerProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function send() {
    if (!text.trim() || pending) return;
    setPending(true);
    setError(null);
    try {
      await onSend(text);
      setText("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <div className="space-y-2">
      {banner}
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        rows={2}
        aria-label={placeholder}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
          {extra}
          <span className="hidden sm:inline">
            <Kbd>Enter</Kbd> to send, <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> for a new line
          </span>
        </div>
        <Button
          size="sm"
          onClick={() => void send()}
          disabled={disabled || pending || !text.trim()}
        >
          <SendIcon />
          {pending ? "Sending…" : submitLabel}
        </Button>
      </div>
      {error ? <p className="text-destructive-foreground text-sm">{error}</p> : null}
    </div>
  );
}
