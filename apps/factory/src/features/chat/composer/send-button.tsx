// A round arrow that submits a message or reply.
// After t3code@cba2f06 apps/web/src/components/chat/ComposerPrimaryActions.tsx (the send button).
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/tooltip";

const BUTTON_CLASS =
  "relative isolate flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-message-action text-message-action-foreground enabled:shadow-message-action/24 shadow-xs transition-all duration-150 outline-none enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 hover:bg-message-action-hover focus-visible:ring-2 focus-visible:ring-ring active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:bg-foreground/12 disabled:text-muted-foreground disabled:shadow-none disabled:hover:scale-100 sm:h-8 sm:w-8 [&_svg]:pointer-events-none";

export function SendButton({
  disabled,
  label,
  reply = false,
  waiting = null,
}: {
  disabled: boolean;
  /** Overrides the label, as the message editor's "Save" does. */
  label?: string;
  reply?: boolean;
  /** "Uploading 2 files…": the send waits for its files, and goes when they finish. */
  waiting?: string | null;
}) {
  const name = label ?? (reply ? "Send reply" : "Send message");
  return (
    <Tooltip>
      {/* The span keeps the tooltip working while the button is disabled. */}
      <TooltipTrigger render={<span className="inline-flex items-center gap-2" />}>
        {waiting ? (
          <span className="text-xs text-muted-foreground max-sm:sr-only" role="status">
            {waiting}
          </span>
        ) : null}
        <button
          aria-busy={waiting ? true : undefined}
          aria-label={waiting ? `${name}: ${waiting} It sends when they finish.` : name}
          className={BUTTON_CLASS}
          disabled={disabled}
          type="submit"
        >
          {waiting ? (
            <Spinner className="size-4" />
          ) : (
            <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 14 14" width="14">
              <path
                d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.8"
              />
            </svg>
          )}
        </button>
      </TooltipTrigger>
      <TooltipPopup side="top">
        <span className="flex flex-col gap-1">
          <span className="flex items-center gap-1.5">
            {name} <Kbd>Enter</Kbd>
          </span>
          <span className="text-muted-foreground">Shift+Enter for a new line</span>
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}
