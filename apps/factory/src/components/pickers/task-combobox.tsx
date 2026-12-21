// Pick tasks, e.g. the tasks a new task needs first. Several can be picked; the list stays open
// while you pick. Data comes in as props; "#12" or words from the title find a task.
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
import { CheckIcon, ChevronDownIcon, CornerUpLeftIcon, PencilIcon } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useRef, useState } from "react";

import { TaskStatusGlyph } from "~/components/task-status";
import type { TaskStatus } from "~/lib/board";

/** One task. The board's task references (needs, dependents) have this shape. */
export interface TaskOption {
  id: string;
  title: string;
  status: TaskStatus;
}

const MAX_RESULTS = 50;

export function rankTasks<T extends TaskOption>(tasks: readonly T[], query: string): T[] {
  const trimmed = query.trim();
  if (!trimmed) return tasks.slice(0, MAX_RESULTS);
  const number = /^#?(\d+)$/.exec(trimmed)?.[1];
  if (number) {
    const exact = tasks.filter((task) => task.id === number);
    const rest = tasks.filter((task) => task.id !== number && task.id.startsWith(number));
    return [...exact, ...rest].slice(0, MAX_RESULTS);
  }
  return matchSorter([...tasks], trimmed, { keys: ["title", "id"] }).slice(0, MAX_RESULTS);
}

function summary(ids: readonly string[]): string {
  if (ids.length > 3) return `${ids.length} tasks`;
  return ids.map((id) => `#${id}`).join(", ");
}

export function TaskCombobox({
  tasks,
  value,
  onChange,
  label,
  placeholder = "None",
  exclude = [],
  disabled = false,
  size = "xs",
  variant = "outline",
  align = "start",
  className,
  property = false,
}: {
  tasks: readonly TaskOption[];
  /** The chosen task IDs (message numbers as strings). */
  value: readonly string[];
  onChange: (ids: string[]) => void;
  /** What is being picked, for screen readers: "Blocked by". */
  label: string;
  placeholder?: string;
  /** Tasks that cannot be picked, such as the task itself. */
  exclude?: readonly string[];
  disabled?: boolean;
  size?: ButtonSize;
  variant?: "outline" | "ghost" | "ghost-muted";
  align?: "start" | "center" | "end";
  className?: string;
  property?: boolean;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const pickable = tasks.filter((task) => !exclude.includes(task.id));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  // A picked task the list does not know (an old or closed one) still shows as picked.
  const selected = value.map(
    (id): TaskOption => byId.get(id) ?? { id, title: `#${id}`, status: "backlog" },
  );
  const filteredItems = rankTasks(pickable, query);

  return (
    <Combobox<TaskOption, true>
      disabled={disabled}
      filteredItems={filteredItems}
      isItemEqualToValue={(a, b) => a.id === b.id}
      itemToStringLabel={(task) => `#${task.id} ${task.title}`}
      items={pickable}
      multiple
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(next) => onChange(next.map((task) => task.id))}
      value={selected}
    >
      <ComboboxTrigger
        render={
          <Button
            aria-label={
              property && value.length > 0
                ? `Edit ${label.toLowerCase()}: ${summary(value)}`
                : `${label}: ${value.length > 0 ? summary(value) : placeholder}`
            }
            className={cn(
              "min-w-0 justify-start",
              property && "group/property",
              property && value.length === 0 && "-ms-2",
              className,
            )}
            disabled={disabled}
            ref={triggerRef}
            size={property ? "compact" : size}
            type="button"
            variant={property ? "ghost" : variant}
          />
        }
      >
        {property ? (
          value.length > 0 ? (
            <PencilIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          ) : null
        ) : (
          <CornerUpLeftIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        )}
        <span
          className={cn(
            "min-w-0 truncate",
            (value.length === 0 || property) && "text-muted-foreground",
          )}
        >
          {property && value.length > 0 ? "Edit" : value.length > 0 ? summary(value) : placeholder}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={
            property
              ? cn(
                  "size-3 text-muted-foreground opacity-0 group-hover/property:opacity-100 group-focus-visible/property:opacity-100",
                  // The pencil already says Edit opens a picker.
                  value.length > 0 && "hidden",
                )
              : "opacity-60"
          }
        />
      </ComboboxTrigger>
      <ComboboxPopup align={align} anchor={triggerRef} className="w-80">
        <ComboboxSearchInput
          aria-label={`Search ${label.toLowerCase()}`}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by #number or title"
          value={query}
        />
        <ComboboxEmpty>No tasks match.</ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-72">
          {(task: TaskOption) => (
            <ComboboxItem key={task.id} selectedFill={false} value={task}>
              <TaskStatusGlyph status={task.status} tooltip={false} />
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                #{task.id}
              </span>
              <span className="min-w-0 truncate">{task.title}</span>
              {value.includes(task.id) ? (
                <CheckIcon aria-hidden="true" className="ms-auto" />
              ) : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
