// The Tasks page's toolbar: find, the Open · Mine · Done · All views, a Filter menu and a Sort
// menu, then the filters in use as chips you can clear.
// Everything lives in the URL. Screen readers hear the number of tasks when the list changes.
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
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { useDebouncedCallback } from "@tanstack/react-pacer";
import {
  ArrowDownUpIcon,
  CircleDotIcon,
  ListFilterIcon,
  SearchIcon,
  UserCheckIcon,
  UserIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useState } from "react";

import { Chip } from "~/components/chip";
import { CountTotal } from "~/components/count-badge";
import { actorName, TASK_STATES, type TaskState } from "~/lib/board";
import { taskStateLabel, TaskStateGlyph } from "~/components/task-state";

import {
  TASK_SORT_LABELS,
  TASK_SORTS,
  type TaskListView,
  type TaskSort,
  type TasksSearch,
} from "./task-list-model";

/** A person, agent or service the filters can pick. */
export interface FilterActor {
  actor: string;
  name: string;
  kind: "person" | "agent" | "service";
}

export interface TaskToolbarProps {
  search: TasksSearch;
  /** Changes the Tasks page's params; undefined removes one. */
  onChange: (patch: Partial<TasksSearch>) => void;
  /** Counts for the view buttons; null while unknown. */
  counts: { open: number | null; mine: number | null };
  actors: readonly FilterActor[];
  /** A new list is on its way (the old rows stay, dimmed). */
  fetching: boolean;
  /** How many tasks the list shows, announced when it changes; null while unknown. */
  resultCount: number | null;
  searchRef?: Ref<HTMLInputElement>;
}

const VIEW_LABELS: Record<TaskListView, string> = {
  open: "Open",
  mine: "Mine",
  done: "Done",
  all: "All",
};

const ANY = "__any__";

function RadioRow({ value, children }: { value: string; children: ReactNode }) {
  return (
    <MenuRadioItem closeOnClick value={value}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{children}</span>
        <MenuRadioItemIndicator className="ms-auto" />
      </span>
    </MenuRadioItem>
  );
}

function FilterSub({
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
  /** The chosen value as people read it, shown next to the filter's name. */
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

function ActorRows({ actors }: { actors: readonly FilterActor[] }) {
  return actors.map((actor) => (
    <RadioRow key={actor.actor} value={actor.actor}>
      {actor.name}
    </RadioRow>
  ));
}

export function TaskToolbar({
  search,
  onChange,
  counts,
  actors,
  fetching,
  resultCount,
  searchRef,
}: TaskToolbarProps) {
  const view = search.view ?? "open";
  const sortLabels: Record<TaskSort, string> = {
    oldest: "Sorted by oldest first",
    newest: "Sorted by newest first",
    updated: "Sorted by recent activity",
    lease: "Sorted by lease ending soonest",
  };
  const sortLabel = sortLabels[search.sort ?? "oldest"];
  // The find box shows what you type, and follows the URL when it changes some other way (Back,
  // a cleared filter). `seen` is the URL's text when you last typed.
  const [draft, setDraft] = useState<{ text: string; seen: string | undefined }>({
    text: search.q ?? "",
    seen: search.q,
  });
  const external = search.q !== draft.seen && (search.q ?? "") !== draft.text.trim();
  const text = external ? (search.q ?? "") : draft.text;
  const setText = (value: string) => setDraft({ text: value, seen: search.q });
  const writeText = useDebouncedCallback(
    (value: string) => onChange({ q: value.trim() || undefined }),
    { wait: 250 },
  );
  const people = actors.filter((actor) => actor.kind !== "agent");
  const nameOf = (actor: string) =>
    actors.find((option) => option.actor === actor)?.name ?? actorName(actor);
  const filterCount = [search.state, search.assignee, search.owner, search.claimedBy].filter(
    (value) => value !== undefined,
  ).length;

  const chips: { key: keyof TasksSearch; label: string }[] = [];
  if (search.state) chips.push({ key: "state", label: `State: ${taskStateLabel(search.state)}` });
  if (search.assignee)
    chips.push({ key: "assignee", label: `Assignee: ${nameOf(search.assignee)}` });
  if (search.owner) chips.push({ key: "owner", label: `Owner: ${nameOf(search.owner)}` });
  if (search.claimedBy)
    chips.push({ key: "claimedBy", label: `Claimed by: ${nameOf(search.claimedBy)}` });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
        <InputGroup className="min-w-0 basis-full sm:basis-0 sm:flex-1">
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
            onChange={(event) => {
              setText(event.target.value);
              writeText(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && text) {
                event.preventDefault();
                setText("");
                // Through the debouncer, so a write still waiting cannot bring the text back.
                writeText("");
              }
            }}
            placeholder="Find tasks"
            ref={searchRef}
            type="search"
            value={text}
          />
          <InputGroupAddon align="inline-end">
            <Kbd>/</Kbd>
          </InputGroupAddon>
        </InputGroup>
        <ToggleGroup
          aria-label="Which tasks"
          className="max-w-full shrink-0 overflow-x-auto"
          onValueChange={(value) => {
            const next = value[0] as TaskListView | undefined;
            if (!next) return;
            onChange({ view: next === "open" ? undefined : next, state: undefined });
          }}
          value={search.state ? [] : [view]}
          variant="segmented"
        >
          {(["open", "mine", "done", "all"] as const).map((option) => {
            const count = option === "open" ? counts.open : option === "mine" ? counts.mine : null;
            return (
              <Toggle key={option} value={option}>
                {VIEW_LABELS[option]}
                {count === 0 ? (
                  <span className="text-xs text-muted-foreground tabular-nums">0</span>
                ) : count !== null ? (
                  <CountTotal count={count} />
                ) : null}
              </Toggle>
            );
          })}
        </ToggleGroup>
        <div className="flex shrink-0 items-center gap-2">
          <Menu>
            <SharedTooltipTrigger
              label="Filter by state, assignee, owner or claim holder"
              render={
                <MenuTrigger render={<Button size="compact" type="button" variant="outline" />} />
              }
            >
              <ListFilterIcon aria-hidden="true" />
              <span className="max-sm:sr-only">Filter</span>
              {filterCount > 0 ? <CountTotal count={filterCount} /> : null}
            </SharedTooltipTrigger>
            <MenuPopup align="start" className="w-56">
              <MenuGroup>
                <MenuGroupLabel>Filter by</MenuGroupLabel>
                <FilterSub
                  icon={CircleDotIcon}
                  label="State"
                  onValueChange={(state) => onChange({ state: state as TaskState | undefined })}
                  value={search.state}
                  valueLabel={search.state ? taskStateLabel(search.state) : undefined}
                >
                  {TASK_STATES.map((state) => (
                    <RadioRow key={state} value={state}>
                      <span className="flex items-center gap-2">
                        <TaskStateGlyph className="size-3.5" state={state} tooltip={false} />
                        {taskStateLabel(state)}
                      </span>
                    </RadioRow>
                  ))}
                </FilterSub>
                <FilterSub
                  icon={UserIcon}
                  label="Assignee"
                  onValueChange={(assignee) => onChange({ assignee })}
                  value={search.assignee}
                  valueLabel={search.assignee ? nameOf(search.assignee) : undefined}
                >
                  <ActorRows actors={actors} />
                </FilterSub>
                <FilterSub
                  icon={UserRoundIcon}
                  label="Owner"
                  onValueChange={(owner) => onChange({ owner })}
                  value={search.owner}
                  valueLabel={search.owner ? nameOf(search.owner) : undefined}
                >
                  <ActorRows actors={people} />
                </FilterSub>
                <FilterSub
                  icon={UserCheckIcon}
                  label="Claimed by"
                  onValueChange={(claimedBy) => onChange({ claimedBy })}
                  value={search.claimedBy}
                  valueLabel={search.claimedBy ? nameOf(search.claimedBy) : undefined}
                >
                  <ActorRows actors={actors} />
                </FilterSub>
              </MenuGroup>
              {filterCount > 0 ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    onClick={() =>
                      onChange({
                        state: undefined,
                        assignee: undefined,
                        owner: undefined,
                        claimedBy: undefined,
                      })
                    }
                  >
                    <XIcon aria-hidden="true" />
                    Clear filters
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
          <Menu>
            <SharedTooltipTrigger
              label={sortLabel}
              render={
                <MenuTrigger
                  render={
                    <Button aria-label={sortLabel} size="icon-sm" type="button" variant="outline" />
                  }
                />
              }
            >
              <ArrowDownUpIcon aria-hidden="true" className="size-3.5" />
            </SharedTooltipTrigger>
            <MenuPopup align="start" className="w-52">
              <MenuGroup>
                <MenuGroupLabel>Sort</MenuGroupLabel>
                <MenuRadioGroup
                  onValueChange={(sort: TaskSort) =>
                    onChange({ sort: sort === "oldest" ? undefined : sort })
                  }
                  value={search.sort ?? "oldest"}
                >
                  {TASK_SORTS.map((sort) => (
                    <RadioRow key={sort} value={sort}>
                      {TASK_SORT_LABELS[sort]}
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
          {chips.map((chip) => (
            <li key={chip.key}>
              <Chip>
                {chip.label}
                <Button
                  aria-label={`Clear ${chip.label}`}
                  onClick={() => onChange({ [chip.key]: undefined })}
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
