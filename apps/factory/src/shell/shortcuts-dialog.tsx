// The keyboard shortcuts dialog ("?", or the account menu): every key, grouped, drawn with the
// copied Kbd. Labels come from shortcuts.ts, after t3code@cba2f06 apps/web/src/keybindings.ts.
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Kbd, KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { useCallback, useId, useRef, useState } from "react";

import {
  directMessagesShortcut,
  keyLabel,
  CHANNEL_SHORTCUTS,
  TASK_SHORTCUTS,
  MESSAGE_BOX_SHORTCUTS,
  type Shortcut,
  SHORTCUTS,
  useFirefoxKeepsShiftK,
  useIsMac,
} from "./shortcuts";

const BOARD_SHORTCUTS: readonly Pick<Shortcut, "keys" | "label" | "detail">[] = [
  SHORTCUTS.switcher,
  SHORTCUTS.sidebar,
  SHORTCUTS.panel,
  SHORTCUTS.escape,
  SHORTCUTS.previousChannel,
  SHORTCUTS.nextChannel,
  SHORTCUTS.directMessages,
  SHORTCUTS.shortcuts,
];

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mac = useIsMac();
  const directMessages = directMessagesShortcut(useFirefoxKeepsShiftK());
  const boardShortcuts = BOARD_SHORTCUTS.map((item) =>
    item === SHORTCUTS.directMessages ? directMessages : item,
  );
  const popupRef = useRef<HTMLDivElement>(null);
  // The header stays put while the list scrolls; a hairline under it shows only once scrolled.
  const [scrolled, setScrolled] = useState(false);
  const [moreBelow, setMoreBelow] = useState(false);
  const bodyRef = useCallback((body: HTMLDivElement | null) => {
    if (!body) return;
    const update = () => {
      setScrolled(body.scrollTop > 0);
      setMoreBelow(body.scrollHeight - body.clientHeight - body.scrollTop > 1);
    };
    const observer = new ResizeObserver(update);
    observer.observe(body);
    if (body.firstElementChild) observer.observe(body.firstElementChild);
    update();
    return () => observer.disconnect();
  }, []);
  // The list reopens at the top, so the hairline resets with it.
  if (!open && scrolled) setScrolled(false);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup
        className="flex flex-col max-h-[min(640px,calc(100dvh-64px))] max-w-[720px] overflow-hidden"
        bottomStickOnMobile={false}
        ref={popupRef}
        initialFocus={popupRef}
        tabIndex={-1}
        closeButtonSize="icon-sm"
      >
        <div
          className={`shrink-0 border-b transition-colors ${scrolled ? "border-border" : "border-transparent"}`}
        >
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>
              Board keys work when you are not typing in a box. {keyLabel("mod", mac)}
              {mac ? "" : "+"}K works everywhere.
            </DialogDescription>
          </DialogHeader>
        </div>
        <div
          ref={bodyRef}
          className={`min-h-0 overflow-y-auto px-6 pb-6 ${moreBelow ? "[mask-image:linear-gradient(to_bottom,black_calc(100%_-_24px),transparent)]" : ""}`}
          onScroll={(event) => {
            const body = event.currentTarget;
            setScrolled(body.scrollTop > 0);
            setMoreBelow(body.scrollHeight - body.clientHeight - body.scrollTop > 1);
          }}
        >
          <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
            <div className="flex flex-col gap-5">
              <ShortcutList items={boardShortcuts} mac={mac} title="Board" />
              <ShortcutList items={CHANNEL_SHORTCUTS} mac={mac} title="Channel page" />
            </div>
            <div className="flex flex-col gap-5">
              <ShortcutList
                items={TASK_SHORTCUTS}
                mac={mac}
                title="Tasks"
                note="Single-letter keys work outside text fields. S, P, A and I change the focused task row or the open task. L changes the labels of the open task."
              />
              <ShortcutList items={MESSAGE_BOX_SHORTCUTS} mac={mac} title="Message box" />
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function ShortcutList({
  title,
  items,
  mac,
  note,
}: {
  title: string;
  items: readonly Pick<Shortcut, "keys" | "label" | "detail">[];
  mac: boolean;
  note?: string;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3 className="mb-1 font-semibold text-muted-foreground text-xs" id={headingId}>
        {title}
      </h3>
      {note ? <p className="mb-2 text-xs leading-4 text-muted-foreground">{note}</p> : null}
      <dl className="divide-y divide-border/60">
        {items.map((item) => (
          <div
            className="flex min-h-7.5 items-center justify-between gap-4 py-1 text-sm"
            key={item.label}
          >
            <dt className="min-w-0">
              {item.label}
              {item.detail ? (
                <p className="mt-0.5 text-xs text-muted-foreground">{item.detail}</p>
              ) : null}
            </dt>
            <dd className="shrink-0">
              <KbdGroup>
                {item.keys.map((key) => (
                  <Kbd key={key}>{keyLabel(key, mac)}</Kbd>
                ))}
              </KbdGroup>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
