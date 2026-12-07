// Pick one person or agent, e.g. a task's assignee. Data comes in as props (the mentionables
// query), ranked with match-sorter on name, handle and actor ID.
// After t3code@cba2f06 apps/web/src/components/chat/ComposerCodeBlockLanguagePicker.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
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
import { CheckIcon, ChevronDownIcon, UserIcon, UserXIcon } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useState } from "react";

import { type ActorKind, Avatar } from "~/components/avatar";

/** One choice. The mentionables query returns this shape. */
export interface ActorOption {
  actor: string;
  /** "Toan Nguyen"; "claude via Toan Nguyen" for an agent. */
  name: string;
  handle?: string;
  kind: ActorKind;
}

const MAX_RESULTS = 50;
// Stands for "no one" in the list; its actor ID is never a real one.
const NONE = "";

export function rankActors<T extends ActorOption>(actors: readonly T[], query: string): T[] {
  const trimmed = query.trim().replace(/^@/, "");
  if (!trimmed) return actors.slice(0, MAX_RESULTS);
  return matchSorter([...actors], trimmed, {
    keys: ["name", "handle", "actor"],
  }).slice(0, MAX_RESULTS);
}

export function ActorCombobox({
  actors,
  value,
  onChange,
  label,
  placeholder = "No one",
  clearLabel = "No one",
  allowClear = true,
  disabled = false,
  size = "xs",
  variant = "outline",
  align = "start",
  className,
}: {
  actors: readonly ActorOption[];
  /** The chosen actor ID, or null for no one. */
  value: string | null;
  onChange: (actor: string | null) => void;
  /** What is being picked, for screen readers and the search box: "Assignee". */
  label: string;
  placeholder?: string;
  clearLabel?: string;
  allowClear?: boolean;
  disabled?: boolean;
  size?: ButtonSize;
  variant?: "outline" | "ghost" | "ghost-muted";
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const none: ActorOption = { actor: NONE, name: clearLabel, kind: "person" };
  const known = actors.find((option) => option.actor === value);
  const selected: ActorOption | null =
    value === null
      ? allowClear
        ? none
        : null
      : (known ?? { actor: value, name: value, kind: "person" });
  const items = allowClear ? [none, ...actors] : [...actors];
  const ranked = rankActors(actors, query);
  const filteredItems = allowClear && !query.trim() ? [none, ...ranked] : ranked;
  const current = value !== null ? selected : null;

  return (
    <Combobox
      autoHighlight
      disabled={disabled}
      filteredItems={filteredItems}
      isItemEqualToValue={(a, b) => a.actor === b.actor}
      itemToStringLabel={(option) => option.name}
      items={items}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(option) => {
        const next = option === null || option.actor === NONE ? null : option.actor;
        if (next !== value) onChange(next);
      }}
      value={selected}
    >
      <ComboboxTrigger
        render={
          <Button
            aria-label={`${label}: ${current ? current.name : placeholder}`}
            className={cn("min-w-0 justify-start", className)}
            disabled={disabled}
            size={size}
            type="button"
            variant={variant}
          />
        }
      >
        {current ? (
          <Avatar actor={current.actor} kind={current.kind} size="xs" />
        ) : (
          <UserIcon aria-hidden="true" className="opacity-60" />
        )}
        <span className={cn("min-w-0 truncate", !current && "text-muted-foreground")}>
          {current ? current.name : placeholder}
        </span>
        <ChevronDownIcon aria-hidden="true" className="opacity-60" />
      </ComboboxTrigger>
      <ComboboxPopup align={align} className="w-64">
        <ComboboxSearchInput
          aria-label={`Search ${label.toLowerCase()}`}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search people and agents"
          value={query}
        />
        <ComboboxEmpty>No one matches.</ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-72">
          {(option: ActorOption) => (
            <ComboboxItem key={option.actor || "none"} value={option}>
              {option.actor === NONE ? (
                <UserXIcon aria-hidden="true" className="size-5 p-0.5" />
              ) : (
                <Avatar actor={option.actor} kind={option.kind} size="xs" />
              )}
              <span className="min-w-0 truncate">{option.name}</span>
              {option.handle ? (
                <span className="min-w-0 shrink truncate text-muted-foreground text-xs">
                  @{option.handle}
                </span>
              ) : null}
              {option.kind === "agent" ? (
                <Badge className="shrink-0" size="sm" variant="secondary">
                  agent
                </Badge>
              ) : null}
              {(option.actor === NONE ? value === null : option.actor === value) ? (
                <CheckIcon aria-hidden="true" className="ms-auto" />
              ) : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
