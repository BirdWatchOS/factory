// Pick people and services for a channel: chips for who is chosen (you first, fixed), and an
// "Add people" button that opens a searchable list. Agent profiles are not offered: a profile
// acts as its person.
// After t3code@cba2f06 apps/web/src/components/ui/combobox.tsx (a multiple combobox) and
// apps/web/src/components/chat/ComposerCodeBlockLanguagePicker.tsx (a search popup on a button).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/combobox";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { Avatar } from "~/components/avatar";

import { type MemberOption, rankMemberOptions } from "./channel-model";

export function MemberPicker({
  options,
  value,
  onChange,
  me,
  label = "Add people",
  searchLabel = "Search people and services",
  max,
  disabled = false,
  className,
  autoFocus = false,
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
}: {
  /** Who can be picked (people and services, without you). */
  options: readonly MemberOption[];
  /** The chosen principals, in the order they were picked. */
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** You, shown first as a chip that cannot be removed. */
  me?: { actor: string; name: string } | undefined;
  /** The button's words. */
  label?: string;
  /** The search box's words. */
  searchLabel?: string;
  /** The most that can be picked; picking past it keeps the first ones. */
  max?: number;
  disabled?: boolean;
  className?: string;
  /**
   * Puts the cursor on the button when it mounts, as Slack puts it in To:. Typing there opens
   * the search with what was typed. Read only on mount.
   */
  autoFocus?: boolean;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // Only when it mounts: later changes of autoFocus (the last person removed) leave focus alone,
  // which may be in the open search.
  const [focusOnMount] = useState(autoFocus);
  useEffect(() => {
    if (focusOnMount) triggerRef.current?.focus();
  }, [focusOnMount]);
  // A letter typed on the closed button starts the search with it, as typing in Slack's To: does.
  const typeToSearch = (event: KeyboardEvent<HTMLButtonElement>) => {
    const text = typedText(event);
    if (open || disabled || text === null) return;
    event.preventDefault();
    setQuery(text);
    setOpen(true);
  };
  const byActor = new Map(options.map((option) => [option.actor, option]));
  const selected = value.map(
    (actor): MemberOption =>
      byActor.get(actor) ?? {
        actor,
        name: actor.slice(actor.indexOf(":") + 1),
        handle: actor.slice(actor.indexOf(":") + 1),
        kind: actor.startsWith("service:") ? "service" : "person",
      },
  );
  const chosen = new Set(value);

  return (
    <div
      aria-describedby={describedBy}
      aria-labelledby={labelledBy}
      className={cn(
        "flex min-h-9 flex-wrap items-center gap-1.5 rounded-[var(--control-radius)] border border-input bg-background p-1 shadow-xs/5 dark:bg-input/32",
        disabled && "opacity-64",
        className,
      )}
      ref={anchorRef}
      role="group"
    >
      {me ? (
        <Badge size="control" variant="secondary" className="min-w-0">
          <Avatar actor={me.actor} kind="person" size="xs" />
          <span className="truncate">{me.name}</span>
          <span className="text-muted-foreground text-xs">you</span>
        </Badge>
      ) : null}
      {selected.map((option) => (
        <Badge size="control" variant="secondary" className="min-w-0" key={option.actor}>
          <Avatar actor={option.actor} kind={option.kind} size="xs" />
          <span className="max-w-40 truncate">{option.name}</span>
          {option.kind === "service" ? (
            <span className="text-muted-foreground text-xs">service</span>
          ) : null}
          <Button
            aria-label={`Remove ${option.name}`}
            disabled={disabled}
            onClick={() => onChange(value.filter((actor) => actor !== option.actor))}
            size="icon-tiny"
            type="button"
            variant="ghost-muted"
          >
            <XIcon />
          </Button>
        </Badge>
      ))}
      <Combobox
        // The first match is highlighted as you type, so Enter adds it.
        autoHighlight
        disabled={disabled}
        filteredItems={rankMemberOptions(options, query)}
        isItemEqualToValue={(a: MemberOption, b: MemberOption) => a.actor === b.actor}
        itemToStringLabel={(option: MemberOption) => option.name}
        items={options}
        multiple
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
        open={open}
        onValueChange={(next: MemberOption[]) =>
          onChange(next.map((option) => option.actor).slice(0, max))
        }
        value={selected}
      >
        {/* A combobox takes no name from its text, so the button says its words as its name. */}
        <ComboboxTrigger
          aria-label={label}
          onKeyDown={typeToSearch}
          ref={triggerRef}
          render={<Button disabled={disabled} size="compact" type="button" variant="ghost-muted" />}
        >
          <PlusIcon aria-hidden />
          {label}
        </ComboboxTrigger>
        {/* The popup holds the search field, so it is a dialog, and a dialog needs a name. */}
        <ComboboxPopup align="start" anchor={anchorRef} aria-label={searchLabel} className="w-72">
          <ComboboxSearchInput
            aria-label={searchLabel}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchLabel}
            value={query}
          />
          <ComboboxEmpty>
            {options.length === 0
              ? "There is no one else to add."
              : query.trim()
                ? `No one matches "${query.trim()}".`
                : "No one matches."}
          </ComboboxEmpty>
          <ComboboxList scrollAreaClassName="max-h-72">
            {(option: MemberOption) => (
              <ComboboxItem key={option.actor} selectedFill={false} value={option}>
                <Avatar actor={option.actor} kind={option.kind} size="xs" />
                <span className="min-w-0 truncate">{option.name}</span>
                <span className="min-w-0 shrink truncate text-muted-foreground text-xs">
                  @{option.handle}
                </span>
                {option.kind === "service" ? (
                  <Badge className="shrink-0" size="sm" variant="secondary">
                    service
                  </Badge>
                ) : null}
                {chosen.has(option.actor) ? (
                  <CheckIcon aria-hidden="true" className="ms-auto" />
                ) : null}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
    </div>
  );
}

/**
 * The text a key press types, or null: one character, not a shortcut (Meta, or Ctrl without Alt;
 * Ctrl with Alt is AltGr, which types). Space only presses the button.
 */
export function typedText(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey">) {
  if (event.metaKey || (event.ctrlKey && !event.altKey)) return null;
  if (Array.from(event.key).length !== 1 || event.key === " ") return null;
  return event.key;
}
