// The large modal for the Settings popup and the Channel settings popup: a page-sized surface over
// a blurred backdrop with T3's responsive viewport padding, the whole window on phones.
// After t3code@cba2f06 apps/web/src/components/AppRouteModal.tsx: the same viewport, popup
// classes and close rules. The caller owns the open state, so there is no router, command palette,
// native titlebar or voice indicator here.
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import { cn } from "../lib/utils";
import { Button } from "../vendor/t3code/components/ui/button";
import { DialogBackdrop } from "../vendor/t3code/components/ui/dialog";
import { closeOpenPopups } from "../vendor/t3code/components/ui/open-popups";
import { SharedTooltipTrigger } from "../vendor/t3code/components/ui/shared-tooltip";

const POPUP_SIZE = {
  page: "sm:max-h-[60rem] sm:max-w-[80rem]",
  // Top-anchored where a full-height popup would start, so switching sections never moves the
  // header or the nav: only the bottom edge follows the content.
  content:
    "sm:w-[min(1120px,100vw-80px)] sm:h-auto sm:max-h-[min(680px,100dvh-96px)] sm:mt-[calc((100dvh-min(680px,100dvh-96px))/2-24px)] lg:mt-[calc((100dvh-min(680px,100dvh-96px))/2-40px)]",
  panel: "sm:max-h-[min(44rem,100%)] sm:max-w-3xl",
} as const;

export interface AppModalProps {
  /** The popup's accessible name, for example "Settings". */
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called when the open or close animation has finished. */
  onOpenChangeComplete?: (open: boolean) => void;
  /** "page" is up to 80rem by 60rem with T3’s responsive viewport margins; "panel" is up to 48rem by 44rem. "content" is up to 1120px wide and follows its content up to 680px. Phones fill the window. */
  size?: "page" | "content" | "panel";
  children: ReactNode;
}

/**
 * Esc, the close button (AppModalClose) or a press on the backdrop closes it. A press that
 * starts inside (selecting text) and ends on the backdrop does not.
 */
export function AppModal({
  label,
  open,
  onOpenChange,
  onOpenChangeComplete,
  size = "page",
  children,
}: AppModalProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  // Text selection that ends on the backdrop is not a dismissal.
  const backdropPressRef = useRef(false);
  const closeReasonRef = useRef<DialogPrimitive.Root.ChangeEventReason | null>(null);

  // Popups opened before a keyboard shortcut opened the modal would stay drawn above it.
  useEffect(() => {
    if (open) closeOpenPopups();
  }, [open]);

  const close = (reason: DialogPrimitive.Root.ChangeEventReason) => {
    // Closing unmounts a focused field without a blur, so fields that save on blur would drop
    // what was typed. Blur first so they save.
    blurFocusedWithin(popupRef.current);
    closeReasonRef.current = reason;
    onOpenChange(false);
  };

  return (
    <DialogPrimitive.Root
      open={open}
      // Portaled layers outside this tree (toasts, confirm dialogs) are not backdrop presses.
      disablePointerDismissal
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) {
          onOpenChange(true);
          return;
        }
        if (eventDetails.reason === "escape-key") {
          // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
          if (eventDetails.event.repeat) return eventDetails.cancel();
          // Esc from a layer outside this modal is that layer's to handle.
          const target = eventDetails.event.target;
          if (
            target !== document.body &&
            target instanceof Node &&
            !popupRef.current?.contains(target)
          ) {
            return eventDetails.cancel();
          }
        }
        close(eventDetails.reason);
      }}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport
          className={cn(
            "fixed inset-0 z-50 flex items-center justify-center sm:p-6 sm:pt-6 lg:p-10",
            size === "content" && "sm:items-start",
          )}
          onPointerDown={(event) => {
            backdropPressRef.current = event.target === event.currentTarget;
          }}
          // A press released inside the popup still clicks the viewport, their common ancestor.
          onPointerUp={(event) => {
            if (event.target !== event.currentTarget) backdropPressRef.current = false;
          }}
          onClick={(event) => {
            const fromBackdrop = backdropPressRef.current && event.target === event.currentTarget;
            backdropPressRef.current = false;
            if (fromBackdrop) close("outside-press");
          }}
        >
          <DialogPrimitive.Popup
            ref={popupRef}
            // Focus the surface, not its first control: no stray focus ring, no phone keyboard.
            initialFocus={popupRef}
            // Back to the opener only after a keyboard close; after a pointer close it would
            // paint a focus ring.
            finalFocus={(closeType) =>
              closeType === "keyboard" || closeReasonRef.current === "imperative-action"
            }
            aria-label={label}
            data-slot="dialog-popup"
            className={cn(
              "relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground outline-none sm:rounded-2xl sm:border sm:shadow-2xl/40 transition-[opacity,scale] duration-150 ease-out data-starting-style:scale-[0.985] data-starting-style:opacity-0 data-ending-style:scale-[0.985] data-ending-style:opacity-0 max-sm:pb-safe",
              POPUP_SIZE[size],
            )}
          >
            {children}
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function blurFocusedWithin(container: HTMLElement | null) {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && container?.contains(focused)) focused.blur();
}

/** The modal's close button: an X with the tooltip "Close (Esc)". */
export function AppModalClose() {
  return (
    <SharedTooltipTrigger
      render={
        <DialogPrimitive.Close
          aria-label="Close"
          render={<Button size="icon-sm" variant="ghost" />}
        />
      }
      label="Close (Esc)"
      side="bottom"
    >
      <XIcon />
    </SharedTooltipTrigger>
  );
}
