// The keyboard shortcuts dialog ("?", or the account menu): every key, grouped, drawn with the
// copied Kbd. Labels come from shortcuts.ts, after t3code@cba2f06 apps/web/src/keybindings.ts.
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Kbd, KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { useId } from "react";

import { keyLabel, MESSAGE_BOX_SHORTCUTS, type Shortcut, SHORTCUTS, useIsMac } from "./shortcuts";

const BOARD_SHORTCUTS: readonly Pick<Shortcut, "keys" | "label">[] = [
  SHORTCUTS.switcher,
  SHORTCUTS.sidebar,
  SHORTCUTS.panel,
  SHORTCUTS.escape,
  SHORTCUTS.previousChannel,
  SHORTCUTS.nextChannel,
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
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Board keys work when you are not typing in a box. {keyLabel("mod", mac)}
            {mac ? "" : "+"}K works everywhere.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-5">
          <ShortcutList items={BOARD_SHORTCUTS} mac={mac} title="Board" />
          <ShortcutList items={MESSAGE_BOX_SHORTCUTS} mac={mac} title="Message box" />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function ShortcutList({
  title,
  items,
  mac,
}: {
  title: string;
  items: readonly Pick<Shortcut, "keys" | "label">[];
  mac: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3 className="mb-1 font-medium text-muted-foreground text-xs" id={headingId}>
        {title}
      </h3>
      <dl className="divide-y divide-border/60">
        {items.map((item) => (
          <div className="flex items-center justify-between gap-4 py-2 text-sm" key={item.label}>
            <dt className="min-w-0">{item.label}</dt>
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
