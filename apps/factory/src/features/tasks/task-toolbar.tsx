// The Tasks page's toolbar, as in Linear: Find (on the server), the Active · Backlog · All views
// with their counts, the Assigned to me toggle, a Filter menu (status, priority, assignee,
// creator, label, blocked, agent), a Display menu (group by status or priority, and the sort),
// then the filters in use as chips you can clear. Everything lives in the URL. Screen readers
// hear the number of tasks when the list changes.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestListFilters.tsx and
// apps/web/src/components/issue/IssuesPage.tsx (search and filters above the list).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input-group";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import {
  Toggle as SegmentToggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { useQuery } from "@tanstack/react-query";
import {
  BotIcon,
  CircleDotIcon,
  ListFilterIcon,
  OctagonAlertIcon,
  SearchIcon,
  SignalHighIcon,
  SlidersHorizontalIcon,
  TagIcon,
  UserIcon,
  UserRoundCheckIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useEffect, useEffectEvent, useRef } from "react";

import { Chip } from "~/components/chip";
import { CountTotal } from "~/components/count-badge";
import { labelText, visibleLabels } from "~/components/label-chips";
import {
  PRIORITY_LIST_ORDER,
  TaskPriorityIcon,
  taskPriorityLabel,
} from "~/components/task-priority";
import { TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import { actorName, TASK_STATUS_IDS, type TaskPriority, type TaskStatus } from "~/lib/board";
import { fillPath } from "~/lib/router";

import { findLost, findNow, findQuery, queryOf, seeFind, typeFind, useFindText } from "./find-box";
import { taskQueries } from "./queries";
import {
  activeFilters,
  NO_FILTERS,
  TASK_SORT_LABELS,
  TASK_SORTS,
  TASK_VIEWS,
  type TaskListView,
  type TaskSort,
  type TasksSearch,
  labelFilterText,
  VIEW_LABELS,
} from "./task-list-model";

/** A person, agent or service the filters can pick. */
export interface FilterActor {
  actor: string;
  name: string;
  kind: "person" | "agent" | "service";
}

export interface TaskToolbarProps {
  board: string;
  search: TasksSearch;
  /** Changes the Tasks page's params; undefined removes one. */
  onChange: (patch: Partial<TasksSearch>) => void;
  /** Counts for the view buttons, with the filters; null while unknown. */
  counts: Record<TaskListView, number> | null;
  actors: readonly FilterActor[];
  /** A new list is on its way (the old rows stay, dimmed). */
  fetching: boolean;
  /** How many tasks the list shows, announced when it changes; null while unknown. */
  resultCount: number | null;
  searchRef?: Ref<HTMLInputElement>;
}

const ANY = "__any__";

const STATUS_ICONS = Object.fromEntries(
  TASK_STATUS_IDS.map((status) => [
    status,
    <TaskStatusGlyph decorative key={status} status={status} />,
  ]),
) as Record<TaskStatus, ReactNode>;

const PRIORITY_ICONS = Object.fromEntries(
  PRIORITY_LIST_ORDER.map((priority) => [
    priority,
    <TaskPriorityIcon decorative key={priority} priority={priority} />,
  ]),
) as Record<TaskPriority, ReactNode>;

function RadioRow({ value, children }: { value: string; children: ReactNode }) {
  return (
    <MenuRadioItem closeOnClick value={value}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{children}</span>
        <MenuRadioItemIndicator className="ms-auto" />
      </span>
    </MenuRadioItem>
  );
}

/** A filter that takes one value (a person, a label), with Any to clear it. */
function OneOfSub({
  icon: Icon,
  label,
  value,
  valueLabel,
  onValueChange,
  children,
}: {
  icon: typeof UserIcon;
  label: string;
  value: string | undefined;
  valueLabel?: string | undefined;
  onValueChange: (value: string | undefined) => void;
  children: ReactNode;
}) {
  return (
    <MenuSub>
      <MenuSubTrigger>
        <Icon aria-hidden="true" />
        <span className="flex-1">{label}</span>
        {value !== undefined ? (
          <span className="max-w-28 truncate text-muted-foreground text-xs">
            {valueLabel ?? value}
          </span>
        ) : null}
      </MenuSubTrigger>
      <MenuSubPopup className="max-h-80 w-60 overflow-y-auto">
        <MenuRadioGroup
          onValueChange={(next: string) => onValueChange(next === ANY ? undefined : next)}
          value={value ?? ANY}
        >
          <RadioRow value={ANY}>Any</RadioRow>
          {children}
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  );
}

/** A filter that takes several values (statuses, priorities): checkboxes that stay open. */
function SomeOfSub<T extends string>({
  icon: Icon,
  label,
  options,
  value,
  onValueChange,
  optionLabel,
  optionIcons,
}: {
  icon: typeof UserIcon;
  label: string;
  options: readonly T[];
  value: readonly T[] | undefined;
  onValueChange: (value: T[] | undefined) => void;
  optionLabel: (option: T) => string;
  optionIcons: Record<T, ReactNode>;
}) {
  const chosen = value ?? [];
  return (
    <MenuSub>
      <MenuSubTrigger>
        <Icon aria-hidden="true" />
        <span className="flex-1">{label}</span>
        {chosen.length > 0 ? (
          <span className="max-w-28 truncate text-muted-foreground text-xs">
            {chosen.length === 1 ? optionLabel(chosen[0]!) : `${chosen.length} picked`}
          </span>
        ) : null}
      </MenuSubTrigger>
      <MenuSubPopup className="w-56">
        {options.map((option) => (
          <MenuCheckboxItem
            checked={chosen.includes(option)}
            key={option}
            onCheckedChange={(checked) => {
              const next = checked
                ? options.filter((o) => o === option || chosen.includes(o))
                : chosen.filter((o) => o !== option);
              onValueChange(next.length > 0 ? next : undefined);
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              {optionIcons[option]}
              <span className="truncate">{optionLabel(option)}</span>
            </span>
          </MenuCheckboxItem>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}

/** The labels on the board's open tasks, loaded when the Label filter opens. */
function LabelRows({ board }: { board: string }) {
  const open = useQuery(taskQueries.open(board)).data;
  const seen = new Map<string, string>();
  for (const summary of open?.tasks ?? []) {
    for (const [key, value] of visibleLabels(summary.root.labels)) {
      const id = value ? `${key}=${value}` : key;
      seen.set(id, labelText(key, value));
    }
  }
  if (!open) return <RadioRow value="__loading__">Loading…</RadioRow>;
  if (seen.size === 0)
    return <p className="px-2 py-1.5 text-muted-foreground text-sm">No labels yet</p>;
  return [...seen.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, text]) => (
      <RadioRow key={id} value={id}>
        {text}
      </RadioRow>
    ));
}

/**
 * The chip whose x takes focus when the chip at `index` is cleared: the next one, else the one
 * before; null when none is left (the Filter button takes it).
 */
export function chipAfterClear<T>(keys: readonly T[], index: number): T | null {
  return keys[index + 1] ?? keys[index - 1] ?? null;
}

export function TaskToolbar({
  board,
  search,
  onChange,
  counts,
  actors,
  fetching,
  resultCount,
  searchRef,
}: TaskToolbarProps) {
  const view = search.view ?? "active";
  const sort = search.sort ?? "updated";
  const grouping = search.group ?? "status";
  // The find box shows what you type, kept outside React for the board (find-box.ts), so a
  // late render with an older q, or the page mounting again, never takes letters away. It takes
  // a new text only from a change from outside: Back, a link, a q it never wrote.
  const findPath = fillPath("/board/$board/tasks", { board });
  const text = useFindText(board, findPath, search.q).text;
  // Written to the URL a moment after the last key, also when the page mounted again meanwhile.
  const setText = (value: string) => typeFind(board, findPath, value, (q) => onChange({ q }));
  // Each q a render shows: one the box never wrote came from outside, and the box takes it. A
  // navigation that was on its way when the box wrote can land with an older q: the box writes
  // its text again.
  const onSeen = useEffectEvent((q: string | undefined) => {
    seeFind(board, q);
    const state = findNow(board);
    if (state && findLost(state, queryOf(window.location.search))) {
      onChange({ q: findQuery(state.text) });
    }
  });
  useEffect(() => onSeen(search.q), [search.q]);
  const people = actors.filter((actor) => actor.kind === "person" && !actor.actor.includes("+"));
  const nameOf = (actor: string) =>
    actor === "me"
      ? "Me"
      : actor === "none"
        ? "No assignee"
        : (actors.find((option) => option.actor === actor)?.name ?? actorName(actor));
  const filterCount = activeFilters(search);

  const chips: { key: keyof TasksSearch; label: string }[] = [];
  if (search.status) {
    chips.push({
      key: "status",
      label: `Status: ${search.status.map(taskStatusLabel).join(", ")}`,
    });
  }
  if (search.priority) {
    chips.push({
      key: "priority",
      label: `Priority: ${search.priority.map(taskPriorityLabel).join(", ")}`,
    });
  }
  if (search.assignee) {
    chips.push({ key: "assignee", label: `Assignee: ${nameOf(search.assignee)}` });
  }
  if (search.creator) chips.push({ key: "creator", label: `Creator: ${nameOf(search.creator)}` });
  if (search.label) chips.push({ key: "label", label: `Label: ${labelFilterText(search.label)}` });
  if (search.blocked) chips.push({ key: "blocked", label: "Blocked" });
  if (search.run) {
    chips.push({
      key: "run",
      label: search.run === "active" ? "Agent running" : "Agent failed",
    });
  }

  // A chip's x removes the chip it sits on: focus goes to the next chip's x (else the one
  // before), else to the Filter button, once the chip is gone, so the keyboard keeps its place.
  const rootRef = useRef<HTMLDivElement>(null);
  const focusAfterClear = useRef<{ cleared: string; next: string | null } | null>(null);
  const chipKeys = chips.map((chip) => chip.key).join(" ");
  useEffect(() => {
    const after = focusAfterClear.current;
    const root = rootRef.current;
    if (!after || !root || chipKeys.split(" ").includes(after.cleared)) return;
    focusAfterClear.current = null;
    const active = document.activeElement;
    // Focus the person moved since stays where it is.
    if (active && active !== document.body) return;
    const target =
      (after.next === null
        ? null
        : root.querySelector<HTMLElement>(`[data-filter-chip="${after.next}"] button`)) ??
      root.querySelector<HTMLElement>("[data-filter-trigger]");
    target?.focus();
  }, [chipKeys]);
  const clearChip = (index: number) => {
    const keys = chips.map((chip) => chip.key);
    focusAfterClear.current = { cleared: keys[index]!, next: chipAfterClear(keys, index) };
    onChange({ [keys[index]!]: undefined });
  };

  return (
    <div className="flex flex-col gap-2" ref={rootRef}>
      <div className="flex min-w-0 flex-wrap items-center gap-2 lg:flex-nowrap">
        {/* A container, so the "/" hint hides when the box is squeezed to little more than its
            icon (the task panel open beside it) instead of spilling over the view tabs. */}
        <div className="@container/find min-w-0 basis-full sm:basis-0 sm:flex-1">
          <InputGroup className="w-full">
            <InputGroupAddon>
              {fetching ? (
                <Spinner aria-hidden="true" className="size-3.5" />
              ) : (
                <SearchIcon aria-hidden="true" />
              )}
            </InputGroupAddon>
            <InputGroupInput
              size="sm"
              aria-label="Find tasks"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && text) {
                  event.preventDefault();
                  // Written as typing is, so a write still waiting cannot bring the text back.
                  setText("");
                }
              }}
              placeholder="Find tasks"
              ref={searchRef}
              type="search"
              value={text}
            />
            <InputGroupAddon align="inline-end" className="@max-[9rem]/find:hidden">
              <Kbd>/</Kbd>
            </InputGroupAddon>
          </InputGroup>
        </div>
        <ToggleGroup
          aria-label="Which tasks"
          className="max-w-full shrink-0 overflow-x-auto"
          onValueChange={(value) => {
            const next = value[0] as TaskListView | undefined;
            if (!next) return;
            onChange({ view: next === "active" ? undefined : next });
          }}
          value={[view]}
          variant="segmented"
        >
          {TASK_VIEWS.map((option) => {
            const count = counts?.[option] ?? null;
            return (
              <SegmentToggle key={option} value={option}>
                {VIEW_LABELS[option]}
                {count === 0 ? (
                  <span className="text-xs text-muted-foreground tabular-nums">0</span>
                ) : count !== null ? (
                  <CountTotal count={count} />
                ) : null}
              </SegmentToggle>
            );
          })}
        </ToggleGroup>
        <div className="flex shrink-0 items-center gap-2">
          <Toggle
            aria-label="Assigned to me"
            onPressedChange={(pressed) =>
              onChange({ mine: pressed ? true : undefined, assignee: undefined })
            }
            pressed={search.mine === true}
            size="sm"
            variant="outline"
          >
            <UserRoundCheckIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Assigned to me</span>
          </Toggle>
          {/* Not modal, as in Linear: a click outside (the Find tasks box, say) closes the menu
              and lands where it was aimed, so typing goes on there. A modal menu covers the page
              while open, so the click only closed it and focus went back to the Filter button. */}
          <Menu modal={false}>
            <SharedTooltipTrigger
              label="Filter tasks"
              render={
                <MenuTrigger
                  render={
                    <Button data-filter-trigger="" size="compact" type="button" variant="outline" />
                  }
                />
              }
            >
              <ListFilterIcon aria-hidden="true" />
              <span className="max-sm:sr-only">Filter</span>
              {filterCount > 0 ? <CountTotal count={filterCount} /> : null}
            </SharedTooltipTrigger>
            <MenuPopup align="start" className="w-56">
              <MenuGroup>
                <MenuGroupLabel>Filter by</MenuGroupLabel>
                <SomeOfSub
                  icon={CircleDotIcon}
                  label="Status"
                  onValueChange={(status) => onChange({ status })}
                  optionIcons={STATUS_ICONS}
                  optionLabel={taskStatusLabel}
                  options={TASK_STATUS_IDS}
                  value={search.status}
                />
                <SomeOfSub
                  icon={SignalHighIcon}
                  label="Priority"
                  onValueChange={(priority) => onChange({ priority })}
                  optionIcons={PRIORITY_ICONS}
                  optionLabel={taskPriorityLabel}
                  options={PRIORITY_LIST_ORDER}
                  value={search.priority}
                />
                <OneOfSub
                  icon={UserIcon}
                  label="Assignee"
                  onValueChange={(assignee) => onChange({ assignee, mine: undefined })}
                  value={search.assignee}
                  valueLabel={search.assignee ? nameOf(search.assignee) : undefined}
                >
                  <RadioRow value="me">Me</RadioRow>
                  <RadioRow value="none">No assignee</RadioRow>
                  {people.map((actor) => (
                    <RadioRow key={actor.actor} value={actor.actor}>
                      {actor.name}
                    </RadioRow>
                  ))}
                </OneOfSub>
                <OneOfSub
                  icon={UserRoundIcon}
                  label="Creator"
                  onValueChange={(creator) => onChange({ creator })}
                  value={search.creator}
                  valueLabel={search.creator ? nameOf(search.creator) : undefined}
                >
                  <RadioRow value="me">Me</RadioRow>
                  {people.map((actor) => (
                    <RadioRow key={actor.actor} value={actor.actor}>
                      {actor.name}
                    </RadioRow>
                  ))}
                </OneOfSub>
                <OneOfSub
                  icon={TagIcon}
                  label="Label"
                  onValueChange={(label) => onChange({ label })}
                  value={search.label}
                >
                  <LabelRows board={board} />
                </OneOfSub>
                <OneOfSub
                  icon={BotIcon}
                  label="Agent"
                  onValueChange={(run) => onChange({ run: run as TasksSearch["run"] })}
                  value={search.run}
                  valueLabel={
                    search.run === "active" ? "Running" : search.run ? "Failed" : undefined
                  }
                >
                  <RadioRow value="active">Agent running</RadioRow>
                  <RadioRow value="failed">Agent failed</RadioRow>
                </OneOfSub>
                <MenuCheckboxItem
                  checked={search.blocked === true}
                  onCheckedChange={(checked) => onChange({ blocked: checked ? true : undefined })}
                >
                  <span className="flex items-center gap-2">
                    <OctagonAlertIcon aria-hidden="true" />
                    Blocked
                  </span>
                </MenuCheckboxItem>
              </MenuGroup>
              {filterCount > 0 ? (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => onChange(NO_FILTERS)}>
                    <XIcon aria-hidden="true" />
                    Clear filters
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
          {/* Not modal either, for the same reason. */}
          <Menu modal={false}>
            <SharedTooltipTrigger
              label={`Display: grouped by ${grouping}, sorted by ${TASK_SORT_LABELS[sort].toLowerCase()}`}
              render={
                <MenuTrigger
                  render={
                    <Button
                      aria-label="Display options"
                      size="compact"
                      type="button"
                      variant="outline"
                    />
                  }
                />
              }
            >
              <SlidersHorizontalIcon aria-hidden="true" className="size-3.5" />
              <span className="max-sm:sr-only">Display</span>
            </SharedTooltipTrigger>
            <MenuPopup align="end" className="w-56">
              <MenuGroup>
                <MenuGroupLabel>Group by</MenuGroupLabel>
                <MenuRadioGroup
                  onValueChange={(next: string) =>
                    onChange({ group: next === "priority" ? "priority" : undefined })
                  }
                  value={grouping}
                >
                  <RadioRow value="status">Status</RadioRow>
                  <RadioRow value="priority">Priority</RadioRow>
                </MenuRadioGroup>
              </MenuGroup>
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel>Sort by</MenuGroupLabel>
                <MenuRadioGroup
                  onValueChange={(next: TaskSort) =>
                    onChange({ sort: next === "updated" ? undefined : next })
                  }
                  value={sort}
                >
                  {TASK_SORTS.map((option) => (
                    <RadioRow key={option} value={option}>
                      {TASK_SORT_LABELS[option]}
                    </RadioRow>
                  ))}
                </MenuRadioGroup>
              </MenuGroup>
            </MenuPopup>
          </Menu>
        </div>
        <span aria-live="polite" className="sr-only">
          {fetching || resultCount === null
            ? ""
            : `${resultCount} ${resultCount === 1 ? "task" : "tasks"}`}
        </span>
      </div>
      {chips.length > 0 ? (
        <ul aria-label="Filters in use" className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip, index) => (
            <li data-filter-chip={chip.key} key={chip.key}>
              <Chip>
                {chip.label}
                <Button
                  aria-label={`Clear ${chip.label}`}
                  onClick={() => clearChip(index)}
                  size="icon-micro"
                  type="button"
                  variant="ghost-muted"
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </Chip>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
