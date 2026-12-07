// The quick switcher (Mod+K, or Search in the sidebar): jump to a channel, a thread by number, a
// page or a person's tasks, search messages, or run an action (such as Browse channels). Rows
// open on click or Enter. Loaded on first use (lazy-dialogs.ts).
// After t3code@cba2f06 apps/web/src/components/CommandPalette.tsx and CommandPaletteResults.tsx
// (grouped Autocomplete inside CommandPaletteContent; a row runs on click and on Enter).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { CommandPaletteContent } from "@birdwatch/factory-ui/src/vendor/t3code/components/CommandPaletteContent";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import {
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/command";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ActivityIcon,
  InboxIcon,
  KeyboardIcon,
  LayoutListIcon,
  ListTodoIcon,
  MessageSquareIcon,
  PlusIcon,
  SettingsIcon,
  SquarePenIcon,
  SunMoonIcon,
} from "lucide-react";
import { useState } from "react";

import { Avatar } from "~/components/avatar";
import { q } from "~/data/queries";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { openBrowseChannels } from "~/features/channels/channel-dialogs-store";
import { SearchResultRow } from "~/features/search/search-results";
import { useMessageSearch } from "~/features/search/queries";
import { titleOf } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { useAppearance } from "~/lib/theme";

import {
  buildSwitcherGroups,
  type SwitcherAction,
  type SwitcherItem,
  type SwitcherPage,
} from "./quick-switcher-model";
import { useShell } from "./shell-context";
import { nextTheme, themeLabel } from "./theme-choice";

export function QuickSwitcher({
  open,
  initialQuery,
  onOpenChange,
}: {
  open: boolean;
  /** Text already in the box when it opens. */
  initialQuery: string;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <CommandDialog onOpenChange={onOpenChange} open={open}>
      <CommandDialogPopup aria-label="Search">
        <SwitcherContent initialQuery={initialQuery} onClose={() => onOpenChange(false)} />
      </CommandDialogPopup>
    </CommandDialog>
  );
}

function SwitcherContent({ initialQuery, onClose }: { initialQuery: string; onClose: () => void }) {
  const shell = useShell();
  const { board } = shell;
  const navigate = useNavigate();
  const { theme, setTheme } = useAppearance();
  const [query, setQuery] = useState(initialQuery);
  const { data: people = [] } = useQuery(q.mentionables());
  const search = useMessageSearch(board, query);
  const groups = buildSwitcherGroups({
    query,
    channels: shell.sidebar.channels,
    people,
    messages: search.results,
  });
  const names = new Map(people.map((person) => [person.actor, person.name]));

  const openPage = (page: SwitcherPage) => {
    if (page === "activity") void navigate({ to: "/board/$board", params: { board } });
    if (page === "inbox") void navigate({ to: "/board/$board/inbox", params: { board } });
    if (page === "tasks") void navigate({ to: "/board/$board/tasks", params: { board } });
    if (page === "settings") void navigate({ to: "/board/$board/settings", params: { board } });
  };
  const runAction = (action: SwitcherAction) => {
    if (action === "new-channel") shell.openCreateChannel();
    if (action === "browse-channels") openBrowseChannels();
    if (action === "new-task") shell.openNewTask();
    if (action === "change-theme") setTheme(nextTheme(theme));
    if (action === "shortcuts") shell.openShortcuts();
  };
  const run = (item: SwitcherItem) => {
    onClose();
    switch (item.kind) {
      case "channel":
        void navigate({ to: "/board/$board/c/$", params: { board, _splat: item.channel.path } });
        return;
      case "thread":
        void navigate({ to: ".", search: threadSearch(item.number) });
        return;
      case "page":
        openPage(item.page);
        return;
      case "person":
        // The Tasks page, filtered to what this person or agent is assigned.
        void navigate({
          to: "/board/$board/tasks",
          params: { board },
          search: { assignee: item.person.actor },
        });
        return;
      case "message": {
        // A channel message scrolls to it in the channel; a reply opens its thread in the panel
        // and flashes there. The same as the channel header's search.
        const { root, id, channel } = item.result;
        void navigate({
          to: "/board/$board/c/$",
          params: { board, _splat: channel },
          search:
            id === root ? { message: Number(id) } : { thread: Number(root), message: Number(id) },
        });
        return;
      }
      case "action":
        runAction(item.action);
        return;
    }
  };

  const typed = query.trim().length > 0;
  return (
    <CommandPaletteContent
      footerActionLabel="Open"
      inputProps={{
        "aria-label": "Search",
        placeholder: "Search channels, people and messages, or type #12",
      }}
      items={groups}
      mode="none"
      onValueChange={(next, details) => {
        if (details.reason !== "item-press") setQuery(next);
      }}
      value={query}
    >
      {groups.length > 0 ? (
        <CommandList>
          {groups.map((group) => (
            <CommandGroup items={group.items} key={group.value}>
              <CommandGroupLabel className="flex items-center gap-1.5">
                {group.label}
                {group.value === "messages" && search.pending ? (
                  <Spinner aria-hidden className="size-3" />
                ) : null}
              </CommandGroupLabel>
              <CommandCollection>
                {(item: SwitcherItem) => (
                  <CommandItem
                    className={cn(item.kind === "message" && "items-start py-2")}
                    key={item.value}
                    onClick={() => run(item)}
                    onMouseDown={(event) => event.preventDefault()}
                    value={item.value}
                  >
                    <SwitcherRow board={board} item={item} names={names} query={query} />
                  </CommandItem>
                )}
              </CommandCollection>
            </CommandGroup>
          ))}
        </CommandList>
      ) : null}
      <SearchStatus
        empty={groups.length === 0}
        failed={search.failed}
        pending={search.pending && search.results.length === 0}
        query={typed ? query.trim() : ""}
      />
    </CommandPaletteContent>
  );
}

function SearchStatus({
  query,
  empty,
  pending,
  failed,
}: {
  query: string;
  empty: boolean;
  pending: boolean;
  failed: boolean;
}) {
  if (failed) {
    return (
      <p className="px-4 py-3 text-destructive-foreground text-sm" role="alert">
        Message search failed. Try again in a moment.
      </p>
    );
  }
  if (pending) {
    return (
      <p className="px-4 py-3 text-muted-foreground text-sm" role="status">
        Searching messages…
      </p>
    );
  }
  if (empty && query) {
    return (
      <p className="py-10 text-center text-muted-foreground text-sm" role="status">
        Nothing matches “{query}”.
      </p>
    );
  }
  return null;
}

const PAGE_ICONS = {
  activity: ActivityIcon,
  inbox: InboxIcon,
  tasks: ListTodoIcon,
  settings: SettingsIcon,
} as const;

const ACTION_ICONS = {
  "new-channel": PlusIcon,
  "browse-channels": LayoutListIcon,
  "new-task": SquarePenIcon,
  "change-theme": SunMoonIcon,
  shortcuts: KeyboardIcon,
} as const;

function SwitcherRow({
  board,
  item,
  query,
  names,
}: {
  board: string;
  item: SwitcherItem;
  query: string;
  names: ReadonlyMap<string, string>;
}) {
  const { theme } = useAppearance();
  switch (item.kind) {
    case "channel": {
      const { channel } = item;
      return (
        <>
          <ChannelIcon className="size-4" openTo={channel.openTo} visibility={channel.visibility} />
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              (channel.unread || channel.mentions > 0) && "font-semibold",
            )}
          >
            {channel.path}
          </span>
          {channel.mentions > 0 ? (
            <CommandShortcut className="tracking-normal">
              {channel.mentions === 1 ? "1 mention" : `${channel.mentions} mentions`}
            </CommandShortcut>
          ) : null}
        </>
      );
    }
    case "thread":
      return <ThreadRow board={board} number={item.number} />;
    case "page": {
      const Icon = PAGE_ICONS[item.page];
      return (
        <>
          <Icon aria-hidden className="size-4" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
        </>
      );
    }
    case "person": {
      const { person } = item;
      return (
        <>
          <Avatar actor={person.actor} kind={person.kind} size="xs" />
          <span className="min-w-0 truncate">{person.name}</span>
          {person.kind === "person" ? (
            <span className="shrink-0 text-muted-foreground text-xs">@{person.handle}</span>
          ) : (
            <Badge size="sm" variant="secondary">
              {person.kind === "agent" ? "Agent" : "Service"}
            </Badge>
          )}
          <CommandShortcut className="tracking-normal">Assigned tasks</CommandShortcut>
        </>
      );
    }
    case "message":
      return (
        <SearchResultRow
          authorName={names.get(item.result.author.actor) ?? null}
          query={query}
          result={item.result}
        />
      );
    case "action": {
      const Icon = ACTION_ICONS[item.action];
      return (
        <>
          <Icon aria-hidden className="size-4" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.action === "change-theme" ? (
            <CommandShortcut className="tracking-normal">
              {themeLabel(theme)} → {themeLabel(nextTheme(theme))}
            </CommandShortcut>
          ) : null}
        </>
      );
    }
  }
}

/** "#12", with the thread's title once it loads. */
function ThreadRow({ board, number }: { board: string; number: number }) {
  // The whole thread loads for its title, once per number typed: let the ones typed past go.
  const { data, isError } = useQuery({ ...q.thread(board, number), gcTime: 5_000 });
  return (
    <>
      <MessageSquareIcon aria-hidden className="size-4" />
      <span className="shrink-0 tabular-nums">#{number}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {data ? titleOf(data.root.text) : isError ? "No thread with this number" : "Open thread"}
      </span>
    </>
  );
}
