// The task menus, as in Linear: Status (number keys 1 to 6), Priority (0 to 4) and Assignee
// (Assign to me, No assignee, then people ranked by match-sorter), each a combobox with a
// filter box where Enter picks, and Labels, the labels editor in a popover. The task panel's
// header, the Tasks page rows and the Inbox show them; S, P, A and L open them (task-keys.ts).
// Each change shows at once and offers Undo (mutations.ts useUpdateTask).
// After t3code@cba2f06 apps/web/src/components/chat/ComposerCodeBlockLanguagePicker.tsx (a
// combobox with a search box over a short list).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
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
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, TagIcon, UserRoundIcon, UserRoundXIcon } from "lucide-react";
import { matchSorter } from "match-sorter";
import { type ReactElement, type ReactNode, useState } from "react";

import { ActorName, authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { LabelChips, visibleLabels } from "~/components/label-chips";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { TASK_PRIORITIES, TaskPriorityIcon, taskPriorityLabel } from "~/components/task-priority";
import { TASK_STATUSES, TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import { q, useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { actorName, type MessageView, type TaskPriority, type TaskState } from "~/lib/board";

import { type TaskFields, useSetLabels, useUpdateTask } from "./mutations";
import { taskQueries } from "./queries";
import { type TaskMenu, taskTargetKey, useTaskKeyTarget } from "./task-keys";

/** Where the menus sit: the panel header (named buttons), a list row or an Inbox row (icons). */
export type TaskMenuPlace = "header" | "row";

export interface MenuOption {
  value: string;
  label: string;
  icon: ReactNode;
  /** The key that picks it while the filter box is empty ("1"), shown at the row's end. */
  shortcut?: string;
  /** More words the filter box matches. */
  keywords?: string;
}

// At phone width the menus open almost full width under their button (section 13).
const POPUP_CLASS = "w-64 max-sm:w-[calc(100vw-1rem)]";

/** The option a shortcut key picks ("3" is In Progress in the status menu), or null. */
export function optionForKey(options: readonly MenuOption[], key: string): MenuOption | null {
  return options.find((option) => option.shortcut?.toLowerCase() === key.toLowerCase()) ?? null;
}

/**
 * A short list to pick one value from, with a filter box. While the box is empty, a shortcut key
 * picks its option at once (Linear's number keys).
 */
export function OptionMenu({
  label,
  options,
  value,
  onPick,
  open,
  onOpenChange,
  trigger,
  children,
  placeholder,
  align = "start",
  empty = "Nothing matches.",
}: {
  /** What is picked, for screen readers: "Status". */
  label: string;
  options: readonly MenuOption[];
  value: string | null;
  onPick: (value: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The trigger button (its look); `children` is its content. */
  trigger: ReactElement;
  children: ReactNode;
  placeholder: string;
  align?: "start" | "center" | "end";
  empty?: string;
}) {
  const [query, setQuery] = useState("");
  const [innerOpen, setInnerOpen] = useState(false);
  const shown = open ?? innerOpen;
  const setOpen = (next: boolean) => {
    if (!next) setQuery("");
    setInnerOpen(next);
    onOpenChange?.(next);
  };
  const selected = options.find((option) => option.value === value) ?? null;
  const filtered = query.trim()
    ? matchSorter([...options], query.trim(), { keys: ["label", "keywords"] })
    : [...options];
  const pick = (option: MenuOption | null) => {
    if (option && option.value !== value) onPick(option.value);
  };
  return (
    <Combobox
      autoHighlight
      filteredItems={filtered}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={(option) => option.label}
      items={options}
      onOpenChange={setOpen}
      onValueChange={pick}
      open={shown}
      value={selected}
    >
      <ComboboxTrigger render={trigger}>{children}</ComboboxTrigger>
      <ComboboxPopup align={align} className={POPUP_CLASS}>
        <ComboboxSearchInput
          aria-label={`Filter ${label.toLowerCase()}`}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (query || event.metaKey || event.ctrlKey || event.altKey) return;
            const hit = optionForKey(options, event.key);
            if (!hit) return;
            event.preventDefault();
            pick(hit);
            setOpen(false);
          }}
          placeholder={placeholder}
          value={query}
        />
        <ComboboxEmpty>{empty}</ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-72">
          {(option: MenuOption) => (
            <ComboboxItem key={option.value || "none"} selectedFill={false} value={option}>
              <span className="flex size-4 shrink-0 items-center justify-center">
                {option.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.value === value ? (
                <CheckIcon aria-hidden="true" className="size-3.5" />
              ) : null}
              {option.shortcut ? <Kbd className="ms-1">{option.shortcut}</Kbd> : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

export const STATUS_OPTIONS: MenuOption[] = TASK_STATUSES.map((status) => ({
  value: status.id,
  label: status.label,
  icon: <TaskStatusGlyph status={status.id} tooltip={false} />,
  shortcut: status.key,
}));

export const PRIORITY_OPTIONS: MenuOption[] = TASK_PRIORITIES.map((priority) => ({
  value: priority.id,
  label: priority.label,
  icon: <TaskPriorityIcon priority={priority.id} tooltip={false} />,
  shortcut: priority.key,
}));

const ME = "__me__";
const NONE = "__none__";

/** A trigger button: named in the header, an icon in a row. */
function triggerButton(place: TaskMenuPlace, label: string, disabled: boolean, className?: string) {
  return place === "header" ? (
    <Button
      aria-label={label}
      className={cn("min-w-0 max-w-full", className)}
      disabled={disabled}
      size="xs"
      type="button"
      variant="outline"
    />
  ) : (
    <Button
      aria-label={label}
      className={cn("relative z-10", className)}
      disabled={disabled}
      size="icon-xs"
      type="button"
      variant="ghost"
    />
  );
}

/** The status menu. In a row the trigger is the glyph alone. */
export function StatusMenu({
  status,
  onPick,
  place,
  disabled = false,
  open,
  onOpenChange,
}: {
  status: TaskState;
  onPick: (status: TaskState) => void;
  place: TaskMenuPlace;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const label = taskStatusLabel(status);
  return (
    <OptionMenu
      label="Status"
      onPick={(value) => onPick(value as TaskState)}
      options={STATUS_OPTIONS}
      placeholder="Change status…"
      trigger={triggerButton(place, `Status: ${label}. Change status (S)`, disabled)}
      value={status}
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      <TaskStatusGlyph status={status} tooltip={false} />
      {place === "header" ? <span className="truncate">{label}</span> : null}
    </OptionMenu>
  );
}

/** The priority menu. In the header, No priority shows its icon alone. */
export function PriorityMenu({
  priority,
  onPick,
  place,
  disabled = false,
  open,
  onOpenChange,
}: {
  priority: TaskPriority;
  onPick: (priority: TaskPriority) => void;
  place: TaskMenuPlace;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const label = taskPriorityLabel(priority);
  return (
    <OptionMenu
      label="Priority"
      onPick={(value) => onPick(value as TaskPriority)}
      options={PRIORITY_OPTIONS}
      placeholder="Set priority…"
      trigger={triggerButton(
        place,
        `Priority: ${label}. Set priority (P)`,
        disabled,
        place === "header" && priority === "none" ? "px-1.5" : undefined,
      )}
      value={priority}
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      <TaskPriorityIcon priority={priority} tooltip={false} />
      {place === "header" && priority !== "none" ? <span className="truncate">{label}</span> : null}
    </OptionMenu>
  );
}

/** An empty dashed avatar: nobody is assigned. */
function NoAssignee({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/60 text-muted-foreground",
        className,
      )}
    >
      <UserRoundIcon className="size-2.5" />
    </span>
  );
}

/**
 * The assignee menu: Assign to me, No assignee, then the board's people (never agents or
 * services), ranked by match-sorter as you type.
 */
export function AssigneeMenu({
  board,
  assignee,
  onPick,
  place,
  disabled = false,
  open,
  onOpenChange,
}: {
  board: string;
  assignee: string | null;
  onPick: (assignee: string | null) => void;
  place: TaskMenuPlace;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const me = useMe();
  const names = useActorNames();
  const people = (useQuery(q.mentionables(board)).data ?? [])
    .filter((option) => option.kind === "person" && !option.actor.includes("+"))
    .filter((option) => option.actor !== me.principal);
  const options: MenuOption[] = [
    {
      value: ME,
      label: "Assign to me",
      icon: <Avatar actor={me.principal} size="2xs" />,
      shortcut: "I",
      keywords: `${me.name} ${me.handle} me`,
    },
    { value: NONE, label: "No assignee", icon: <UserRoundXIcon className="size-4" /> },
    ...people.map((person) => ({
      value: person.actor,
      label: person.name,
      icon: <Avatar actor={person.actor} size="2xs" />,
      keywords: `${person.handle} ${person.actor}`,
    })),
  ];
  if (assignee && assignee !== me.principal && !people.some((p) => p.actor === assignee)) {
    options.push({
      value: assignee,
      label: names.get(assignee) ?? actorName(assignee),
      icon: <Avatar actor={assignee} size="2xs" />,
    });
  }
  const author = assignee ? authorDisplay(assignee, names) : null;
  const label = author ? `Assignee: ${author.name}. Change assignee (A)` : "Assign (A)";
  return (
    <OptionMenu
      empty="No one matches."
      label="Assignee"
      {...(onOpenChange ? { onOpenChange } : {})}
      onPick={(value) => onPick(value === NONE ? null : value === ME ? me.principal : value)}
      options={options}
      placeholder="Assign to…"
      trigger={triggerButton(place, label, disabled)}
      value={assignee === null ? NONE : assignee === me.principal ? ME : assignee}
      {...(open !== undefined ? { open } : {})}
    >
      {assignee ? (
        <Avatar actor={assignee} size={place === "header" ? "2xs" : "xs"} />
      ) : (
        <NoAssignee className={place === "row" ? "size-5" : undefined} />
      )}
      {place === "header" ? (
        <span className={cn("min-w-0 truncate", !assignee && "text-muted-foreground")}>
          {assignee ? (
            <ActorName actor={assignee} compact name={names.get(assignee)} weight="medium" />
          ) : (
            "Assign"
          )}
        </span>
      ) : null}
    </OptionMenu>
  );
}

/** The labels popover: the task's label chips, or "Label". L opens it. */
export function LabelsMenu({
  root,
  disabled = false,
  open,
  onOpenChange,
}: {
  root: MessageView;
  disabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const setLabels = useSetLabels();
  const shown = visibleLabels(root.labels);
  // The labels on the board's open tasks, offered as you type; loaded once the menu opens.
  const openTasks = useQuery({ ...taskQueries.open(root.board), enabled: open }).data;
  const suggestions = [
    ...new Set(
      (openTasks?.tasks ?? []).flatMap((summary) =>
        visibleLabels(summary.root.labels).map(([key, value]) => (value ? `${key}=${value}` : key)),
      ),
    ),
  ].sort();
  const change = (next: Record<string, string>) => {
    const set: Record<string, string> = {};
    const unset: string[] = [];
    for (const [key, value] of Object.entries(next)) {
      if (key.startsWith("board.")) continue;
      if (root.labels[key] !== value) set[key] = value;
    }
    for (const [key] of shown) {
      if (!(key in next)) unset.push(key);
    }
    if (Object.keys(set).length === 0 && unset.length === 0) return;
    setLabels.mutate({
      board: root.board,
      id: root.id,
      ...(Object.keys(set).length > 0 ? { set } : {}),
      ...(unset.length > 0 ? { unset } : {}),
    });
  };
  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <SharedTooltipTrigger
        label="Labels (L)"
        render={
          <PopoverTrigger
            render={
              <Button
                aria-label={shown.length > 0 ? "Edit labels (L)" : "Add label (L)"}
                className="min-w-0 max-w-full"
                disabled={disabled}
                size="xs"
                type="button"
                variant="outline"
              />
            }
          />
        }
      >
        {shown.length > 0 ? (
          <LabelChips className="flex-nowrap overflow-hidden" labels={root.labels} />
        ) : (
          <>
            <TagIcon aria-hidden="true" />
            <span className="text-muted-foreground">Label</span>
          </>
        )}
      </SharedTooltipTrigger>
      <PopoverPopup align="start" className="w-80 max-sm:w-[calc(100vw-1rem)]">
        <PopoverTitle className="mb-2">Labels</PopoverTitle>
        <LabelsEditor onChange={change} suggestions={suggestions} value={root.labels} />
      </PopoverPopup>
    </Popover>
  );
}

/**
 * A task's menus with their open state and their keys: registers the task under `surface` so S,
 * P, A, L and I reach it (task-keys.ts), and returns what the menus need.
 */
export function useTaskMenus(root: MessageView, surface: "row" | "panel", enabled: boolean) {
  const me = useMe();
  const update = useUpdateTask();
  const [menu, setMenu] = useState<TaskMenu | null>(null);
  const task = root.task;
  const change = (fields: TaskFields) => update(root, fields);
  useTaskKeyTarget(enabled && task ? taskTargetKey(surface, root.board, root.id) : null, {
    // Rows have no labels menu; L on a row opens the task's panel menus only.
    openMenu: (which) => setMenu(surface === "row" && which === "labels" ? null : which),
    assignToMe: () => change({ assignee: task?.assignee === me.principal ? null : me.principal }),
  });
  const control = (which: TaskMenu) => ({
    open: menu === which,
    onOpenChange: (open: boolean) => setMenu(open ? which : null),
  });
  return { change, control, menu, setMenu };
}
