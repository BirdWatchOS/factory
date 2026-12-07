// Pick one channel by its path, e.g. where a new task goes. Data comes in as props (the sidebar's
// channels); type to filter.
// After t3code@cba2f06 apps/web/src/components/chat/ComposerCodeBlockLanguagePicker.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Button,
  type ButtonSize,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/combobox";
import { CheckIcon, ChevronDownIcon, HashIcon } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useState } from "react";

export function rankChannels(channels: readonly string[], query: string): string[] {
  const trimmed = query.trim().replace(/^#/, "");
  if (!trimmed) return [...channels];
  return matchSorter([...channels], trimmed);
}

export function ChannelSelect({
  channels,
  value,
  onChange,
  label = "Channel",
  placeholder = "Pick a channel",
  disabled = false,
  size = "xs",
  variant = "outline",
  align = "start",
  className,
}: {
  /** Channel paths, e.g. ["general", "eng", "eng/db"]. */
  channels: readonly string[];
  value: string | null;
  onChange: (path: string) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  size?: ButtonSize;
  variant?: "outline" | "ghost" | "ghost-muted";
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const items = value !== null && !channels.includes(value) ? [value, ...channels] : [...channels];

  return (
    <Combobox
      autoHighlight
      disabled={disabled}
      filteredItems={rankChannels(items, query)}
      items={items}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(path) => {
        if (path !== null && path !== value) onChange(path);
      }}
      value={value}
    >
      <ComboboxTrigger
        render={
          <Button
            aria-label={`${label}: ${value ? `#${value}` : placeholder}`}
            className={cn("min-w-0 justify-start", className)}
            disabled={disabled}
            size={size}
            type="button"
            variant={variant}
          />
        }
      >
        <HashIcon aria-hidden="true" className="opacity-60" />
        <span className={cn("min-w-0 truncate", !value && "text-muted-foreground")}>
          {value ?? placeholder}
        </span>
        <ChevronDownIcon aria-hidden="true" className="opacity-60" />
      </ComboboxTrigger>
      <ComboboxPopup align={align} className="w-60">
        <ComboboxSearchInput
          aria-label="Search channels"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search channels"
          value={query}
        />
        <ComboboxEmpty>No channels match.</ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-72">
          {(path: string) => (
            <ComboboxItem key={path} value={path}>
              <HashIcon aria-hidden="true" />
              <span className="min-w-0 truncate">{path}</span>
              {path === value ? <CheckIcon aria-hidden="true" className="ms-auto" /> : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
