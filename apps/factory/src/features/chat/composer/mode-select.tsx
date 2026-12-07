// Message or Task: what Enter makes in a channel.
import {
  ComposerControlIcon,
  ComposerSelectControl,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerControl";
import {
  Select,
  SelectItem,
  SelectPopup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/select";
import { ChevronDownIcon, ListChecksIcon, MessageSquareIcon } from "lucide-react";

import type { ComposerMode } from "./drafts-store";

const MODES = {
  message: { label: "Message", hint: "Start a thread", icon: MessageSquareIcon },
  task: { label: "Task", hint: "Others can claim it", icon: ListChecksIcon },
} as const;

const ORDER: ComposerMode[] = ["message", "task"];

export function ModeSelect({
  mode,
  onChange,
  onOpenChange,
}: {
  mode: ComposerMode;
  onChange: (mode: ComposerMode) => void;
  /** Whether its list is open, so the composer leaves Esc to it. */
  onOpenChange?: (open: boolean) => void;
}) {
  const current = MODES[mode];
  return (
    <Select
      onOpenChange={(open) => onOpenChange?.(open)}
      onValueChange={(value) => {
        if (value === "message" || value === "task") onChange(value);
      }}
      value={mode}
    >
      <ComposerSelectControl aria-label={`Send as: ${current.label}`} size="sm">
        <ComposerControlIcon icon={current.icon} />
        <span data-composer-control-label>{current.label}</span>
        <ChevronDownIcon
          aria-hidden="true"
          className="size-3 opacity-60"
          data-composer-control-chevron
        />
      </ComposerSelectControl>
      <SelectPopup align="start" alignItemWithTrigger={false} matchTriggerWidth={false} side="top">
        {ORDER.map((value) => {
          const item = MODES[value];
          const Icon = item.icon;
          return (
            <SelectItem key={value} value={value}>
              <span className="flex items-start gap-2 py-0.5">
                <Icon aria-hidden="true" className="mt-0.5" />
                <span className="flex flex-col">
                  <span>{item.label}</span>
                  <span className="text-muted-foreground text-xs">{item.hint}</span>
                </span>
              </span>
            </SelectItem>
          );
        })}
      </SelectPopup>
    </Select>
  );
}
