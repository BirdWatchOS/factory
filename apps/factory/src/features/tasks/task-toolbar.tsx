// The Tasks page's toolbar: find, the Open · Mine · Done · All views, a Filter menu and a Sort
// menu, the page's own actions on the right, then the filters in use as chips you can clear.
// Everything lives in the URL. Screen readers hear the number of tasks when the list changes.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestListFilters.tsx and
// apps/web/src/components/issue/IssuesPage.tsx (toolbar, list actions at the top of the body).
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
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
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { useDebouncedCallback } from "@tanstack/react-pacer";
import {
  ArrowDownUpIcon,
  CircleDotIcon,
  HashIcon,
  ListFilterIcon,
  SearchIcon,
  UserCheckIcon,
  UserIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useState } from "react";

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
  channels: readonly string[];
  actors: readonly FilterActor[];
  /** A new list is on its way (the old rows stay, dimmed). */
  fetching: boolean;
  /** How many tasks the list shows, announced when it changes; null while unknown. */
  resultCount: number | null;
  /** The page's buttons, on the right of the first row ("New task" last). */
  actions?: ReactNode;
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
  channels,
  actors,
  fetching,
  resultCount,
  actions,
  searchRef,
}: TaskToolbarProps) {
  const view = search.view ?? "open";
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
  const filterCount = [
    search.state,
    search.channel,
    search.assignee,
    search.owner,
    search.claimedBy,
  ].filter((value) => value !== undefined).length;

  const chips: { key: keyof TasksSearch; label: string }[] = [];
  if (search.state) chips.push({ key: "state", label: `State: ${taskStateLabel(search.state)}` });
  if (search.channel) chips.push({ key: "channel", label: `Channel: #${search.channel}` });
  if (search.assignee)
    chips.push({ key: "assignee", label: `Assignee: ${nameOf(search.assignee)}` });
  if (search.owner) chips.push({ key: "owner", label: `Owner: ${nameOf(search.owner)}` });
  if (search.claimedBy)
    chips.push({ key: "claimedBy", label: `Claimed by: ${nameOf(search.claimedBy)}` });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:w-64 **:[input]:h-8">
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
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
          <InputGroupAddon align="inline-end" className="max-sm:hidden">
            <Kbd>/</Kbd>
          </InputGroupAddon>
        </InputGroup>
        <ToggleGroup
          aria-label="Which tasks"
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
                {count !== null ? (
                  <span className="text-muted-foreground tabular-nums">{count}</span>
                ) : null}
              </Toggle>
            );
          })}
        </ToggleGroup>
        <Menu>
          <MenuTrigger render={<Button size="sm" type="button" variant="outline" />}>
            <ListFilterIcon aria-hidden="true" />
            Filter
            {filterCount > 0 ? (
              <Badge size="sm" variant="secondary">
                {filterCount}
              </Badge>
            ) : null}
          </MenuTrigger>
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
                icon={HashIcon}
                label="Channel"
                onValueChange={(channel) => onChange({ channel })}
                value={search.channel}
                valueLabel={search.channel ? `#${search.channel}` : undefined}
              >
                {channels.map((channel) => (
                  <RadioRow key={channel} value={channel}>
                    #{channel}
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
                      channel: undefined,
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
          <MenuTrigger render={<Button size="sm" type="button" variant="outline" />}>
            <ArrowDownUpIcon aria-hidden="true" />
            <span className="max-sm:sr-only">{TASK_SORT_LABELS[search.sort ?? "oldest"]}</span>
          </MenuTrigger>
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
        <span className="inline-flex size-4 items-center">
          {fetching ? (
            <Spinner aria-hidden="true" className="size-3.5 text-muted-foreground" />
          ) : null}
        </span>
        <span aria-live="polite" className="sr-only">
          {fetching || resultCount === null
            ? ""
            : `${resultCount} ${resultCount === 1 ? "task" : "tasks"}`}
        </span>
        {actions ? <div className="ms-auto flex items-center gap-2">{actions}</div> : null}
      </div>
      {chips.length > 0 ? (
        <ul aria-label="Filters in use" className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Badge className="h-6 gap-1 ps-2 pe-0.5 font-normal" size="lg" variant="outline">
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
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
