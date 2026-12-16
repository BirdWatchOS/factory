// The emoji picker: frimousse inside our popover. Its data (emojibase-data, English) is served
// from our own origin at /emojibase/en/*.json. The script scripts/copy-emojibase.ts copies it
// before each build. The picker hands back the emoji character. The server stores the name.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import {
  type EmojiPickerListCategoryHeaderProps,
  type EmojiPickerListEmojiProps,
  type EmojiPickerListRowProps,
  EmojiPicker as Frimousse,
} from "frimousse";
import { type ReactElement, useState } from "react";

export const EMOJIBASE_URL = "/emojibase";

function CategoryHeader({ category, className, ...props }: EmojiPickerListCategoryHeaderProps) {
  return (
    <div
      className={cn(
        "bg-popover px-3 pt-3 pb-1.5 font-medium text-muted-foreground text-xs",
        className,
      )}
      {...props}
    >
      {category.label}
    </div>
  );
}

function Row({ children, className, ...props }: EmojiPickerListRowProps) {
  return (
    <div className={cn("scroll-my-1.5 px-1.5", className)} {...props}>
      {children}
    </div>
  );
}

function EmojiButton({ emoji, className, ...props }: EmojiPickerListEmojiProps) {
  return (
    <button
      aria-label={emoji.label}
      className={cn(
        "flex size-8 items-center justify-center rounded-md font-emoji text-lg data-active:bg-accent",
        className,
      )}
      {...props}
    >
      {emoji.emoji}
    </button>
  );
}

const LIST_COMPONENTS = { CategoryHeader, Row, Emoji: EmojiButton };

/** The picker itself, for places that already have their own popup. */
export function EmojiPickerPanel({
  onPick,
  className,
}: {
  onPick: (emoji: string) => void;
  className?: string;
}) {
  return (
    <Frimousse.Root
      className={cn("isolate flex h-[22rem] w-[19rem] flex-col", className)}
      columns={8}
      emojibaseUrl={EMOJIBASE_URL}
      onEmojiSelect={({ emoji }) => onPick(emoji)}
    >
      {/* The stock compact Input, rendering frimousse's search field so its filtering and
          arrow-key handling still apply. */}
      <Input
        aria-label="Search emoji"
        autoFocus
        className="z-10 mx-2 mt-2 w-auto shrink-0"
        placeholder="Search emoji"
        render={<Frimousse.Search />}
        size="compact"
        type="search"
      />
      <Frimousse.Viewport className="relative flex-1 outline-hidden">
        <Frimousse.Loading className="absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
          Loading…
        </Frimousse.Loading>
        <Frimousse.Empty className="absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
          No emoji found.
        </Frimousse.Empty>
        <Frimousse.List className="select-none pb-1.5" components={LIST_COMPONENTS} />
      </Frimousse.Viewport>
      <div className="flex h-10 shrink-0 items-center gap-2 border-t border-border px-3">
        <Frimousse.ActiveEmoji>
          {({ emoji }) =>
            emoji ? (
              <>
                <span className="font-emoji text-lg leading-none">{emoji.emoji}</span>
                <span className="min-w-0 truncate text-muted-foreground text-xs">
                  {emoji.label}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground text-xs">Pick an emoji…</span>
            )
          }
        </Frimousse.ActiveEmoji>
        <Frimousse.SkinToneSelector
          aria-label="Change skin tone"
          className="ms-auto flex size-7 shrink-0 items-center justify-center rounded-md font-emoji text-base hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
    </Frimousse.Root>
  );
}

/**
 * The picker in a popover on `trigger` (an element, as Base UI's render prop takes it). Picking
 * an emoji closes it.
 */
export function EmojiPicker({
  trigger,
  onPick,
  open,
  onOpenChange,
  side = "top",
  align = "start",
}: {
  trigger: ReactElement;
  onPick: (emoji: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  return (
    <Popover onOpenChange={setOpen} open={isOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverPopup align={align} className="overflow-hidden" padding="none" side={side}>
        <EmojiPickerPanel
          onPick={(emoji) => {
            onPick(emoji);
            setOpen(false);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}
