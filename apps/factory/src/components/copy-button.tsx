// Copies text and confirms it next to the button: a small "Copied" toast for a second, and a
// check mark on the button for two seconds.
// After t3code@cba2f06 apps/web/src/components/chat/MessageCopyButton.tsx and
// apps/web/src/components/ui/anchoredCopyToast.ts.
import { anchoredToastManager } from "@birdwatch/factory-ui/src/components/toast";
import {
  Button,
  type ButtonSize,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { CheckIcon, CopyIcon, type LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

const TOAST_MS = 1000;
const CHECK_MS = 2000;

export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  icon: Icon = CopyIcon,
  size = "icon-xs",
  variant = "ghost-muted",
  className,
  children,
}: {
  /** The text, or a function that returns it at click time. */
  value: string | (() => string);
  /** The tooltip and accessible name: "Copy link". */
  label?: string;
  copiedLabel?: string;
  icon?: LucideIcon;
  size?: ButtonSize;
  variant?: "ghost-muted" | "ghost" | "outline";
  className?: string;
  /** Text next to the icon, for a button with words. */
  children?: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);

  // The check mark is a timer: it reverts two seconds after a copy.
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), CHECK_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    const anchor = ref.current;
    try {
      await navigator.clipboard.writeText(typeof value === "function" ? value() : value);
      setCopied(true);
      if (anchor) {
        anchoredToastManager.add({
          title: copiedLabel,
          timeout: TOAST_MS,
          positionerProps: { anchor },
          data: { tooltipStyle: true },
        });
      }
    } catch (error) {
      if (!anchor) return;
      anchoredToastManager.add({
        type: "error",
        title: "Couldn't copy",
        description: error instanceof Error ? error.message : undefined,
        positionerProps: { anchor },
      });
    }
  };

  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          aria-label={children ? undefined : label}
          className={className}
          onClick={() => void copy()}
          ref={ref}
          size={size}
          type="button"
          variant={variant}
        />
      }
    >
      {copied ? (
        <CheckIcon aria-hidden="true" className="size-3 text-primary" />
      ) : (
        <Icon aria-hidden="true" className="size-3" />
      )}
      {children}
    </SharedTooltipTrigger>
  );
}
