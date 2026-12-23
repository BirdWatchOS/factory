// The quick switcher (Mod+K, or Search in the sidebar): jump to a channel, a thread by number, a
// page or a person's tasks, message someone, search messages (your direct messages too), or run
// an action (such as Browse channels or New message). Rows open on click or Enter. Loaded on
// first use (lazy-dialogs.ts).
// After t3code@cba2f06 apps/web/src/components/CommandPalette.tsx and CommandPaletteResults.tsx
// (grouped Autocomplete inside CommandPaletteContent; a row runs on click and on Enter).
import { itemMeta } from "~/lib/item-label";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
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
import { CommandPaletteContent } from "@birdwatch/factory-ui/src/vendor/t3code/components/CommandPaletteContent";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "~/lib/router";
import {
  ActivityIcon,
  BotIcon,
  CircleDotIcon,
  FilesIcon,
  InboxIcon,
  KeyboardIcon,
  LayoutListIcon,
  LinkIcon,
  ListTodoIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  PlusIcon,
  SettingsIcon,
  SignalHighIcon,
  SquarePenIcon,
  SunMoonIcon,
  TagIcon,
  UserIcon,
  UserRoundCheckIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { AgentTag } from "~/components/actor-name";
import { Chip } from "~/components/chip";
import { CountBadge } from "~/components/count-badge";
import { Avatar } from "~/components/avatar";
import { activityQuery, activityTitleQuery } from "~/features/activity/queries";

import { q, type ThreadData } from "~/data/queries";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { conversationName } from "~/features/direct/direct-model";
import { DIRECT_LIST_ROUTE, DIRECT_ROUTE, NEW_DIRECT_ROUTE } from "~/features/direct/paths";
import { directQueries, useDirectConversations } from "~/features/direct/queries";
import { openBrowseChannels } from "~/features/channels/channel-dialogs-store";
import { SearchResultRow } from "~/features/search/search-results";
import { type SearchResult, useMessageSearch } from "~/features/search/queries";
import { SearchLanguageHint } from "~/features/search/search-hint";
import { TaskStatusGlyph } from "~/components/task-status";
import { rootTitle, useOpenRoot } from "~/features/search/root-link";
import { copyWithToast, taskLink } from "~/features/tasks/task-header-controls";
import { availabilityQuery } from "~/features/tasks/agent-run/api";
import { sendBlock } from "~/features/tasks/agent-run/run-model";
import { openSendMenu, sendMenuAvailable } from "~/features/tasks/agent-run/send-to-agent";
import { openTask, runOnOpenTask, type TaskMenu } from "~/features/tasks/task-keys";
import { selectionMenus, useSelectionStore } from "~/features/tasks/selection/selection";
import { threadSearch } from "~/lib/navigation";
import { useAppearance } from "~/lib/theme";

import {
  buildSwitcherGroups,
  pickRecentRoots,
  type RecentRoot,
  searchCutText,
  SWITCHER_CUT_HEIGHT,
  SWITCHER_LABEL_HEIGHT,
  switcherListEnd,
  type SwitcherListLayout,
  SWITCHER_ROW_HEIGHT,
  type SwitcherAction,
  type SwitcherItem,
  type SwitcherPage,
  type SwitcherTaskAction,
} from "./quick-switcher-model";
import { useShell } from "./shell-context";
import { shortcutText, useIsMac } from "./shortcuts";
import { nextTheme, themeLabel } from "./theme-choice";

export function QuickSwitcher({
  open,
  initialQuery,
  opening,
  onOpenChange,
}: {
  open: boolean;
  /** Text already in the box when it opens. */
  initialQuery: string;
  /**
   * Which opening this is (switcher-state.ts): a new one starts the content afresh, even while
   * the last one is still closing.
   */
  opening: number;
  onOpenChange: (open: boolean) => void;
}) {
  // A task action that opens a menu waits until the switcher has finished closing, and the
  // switcher then leaves focus alone, so its closing cannot take focus from the menu.
  const [afterClose, setAfterClose] = useState<(() => void) | null>(null);
  return (
    <CommandDialog
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen || !afterClose) return;
        setAfterClose(null);
        afterClose();
      }}
      open={open}
    >
      {/* Offset T3's viewport padding to 160px at 900px; retain at least 16px on short screens. */}
      <CommandDialogPopup
        aria-label="Search"
        // switcher-state.ts SWITCHER_ATTRIBUTE: Mod+K while it closes keeps focus's way back.
        data-quick-switcher=""
        className="sm:mt-[calc(max(16px,min(160px,17.777778vh))-max(min(25vh,calc(90vh-26.25rem)),10vh))] max-h-[min(80dvh,564px)] max-w-[560px]"
        {...(afterClose ? { finalFocus: false } : {})}
      >
        <SwitcherContent
          initialQuery={initialQuery}
          key={opening}
          onClose={(then) => {
            if (then) setAfterClose(() => then);
            onOpenChange(false);
          }}
        />
      </CommandDialogPopup>
    </CommandDialog>
  );
}

function subscribeToResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/**
 * The stock popup tops out at 564px: 92px go to the input, footer and border, which leaves 472px
 * for the list at most. The list ends on a whole row inside that (fitSwitcherList).
 */
function useListMaxHeight(): number {
  const viewport = useSyncExternalStore(
    subscribeToResize,
    () => window.innerHeight,
    () => 900,
  );
  return Math.max(0, Math.min(472, Math.floor(viewport * 0.8) - 92));
}

/**
 * The list as rendered: each group's heading and rows (offsetHeight ignores the opening scale). A
 * row that is not shown counts as 0px. With no layout at all (every height 0, as in a test DOM),
 * the model's heights stand in, for the groups the list holds.
 */
function measureSwitcherList(
  wrapper: HTMLElement,
  groups: ReadonlyArray<{ items: readonly unknown[] }>,
): SwitcherListLayout {
  const shown = Array.from(
    wrapper.querySelectorAll<HTMLElement>("[data-switcher-group]"),
    (group) => ({
      label: group.querySelector<HTMLElement>("[data-switcher-label]"),
      rows: Array.from(group.querySelectorAll<HTMLElement>("[data-switcher-row]")),
    }),
  );
  const laidOut = shown.some(
    ({ label, rows }) => (label?.offsetHeight ?? 0) > 0 || rows.some((row) => row.offsetHeight > 0),
  );
  if (!laidOut) {
    return groups.map((group) => ({
      label: SWITCHER_LABEL_HEIGHT,
      rows: group.items.map(() => SWITCHER_ROW_HEIGHT),
    }));
  }
  return shown.map(({ label, rows }) => ({
    label: label?.offsetHeight ?? 0,
    rows: rows.map((row) => row.offsetHeight),
  }));
}

/**
 * Caps the list's height where its last row ends whole (switcherListEnd), from the rows' real
 * heights: a row that wraps to two lines at phone width counts as tall as it is. The switcher
 * calls it before the first paint and again for every new list of groups (a new query can keep
 * the list's height but move a wrapped row), and it fits the list again whenever the list or one
 * of its rows changes size (a narrower window).
 */
export function fitSwitcherList(
  wrapper: HTMLDivElement | null,
  maxHeight: number,
  groups: ReadonlyArray<{ items: readonly unknown[] }>,
) {
  if (!wrapper) return;
  const fit = () => {
    wrapper.style.maxHeight = `${switcherListEnd(measureSwitcherList(wrapper, groups), maxHeight)}px`;
  };
  fit();
  const list = wrapper.querySelector('[data-slot="command-list"]');
  if (!list) return;
  const observer = new ResizeObserver(fit);
  observer.observe(list);
  for (const row of wrapper.querySelectorAll("[data-switcher-row]")) observer.observe(row);
  return () => observer.disconnect();
}

function SwitcherContent({
  initialQuery,
  onClose,
}: {
  initialQuery: string;
  /** Closes the switcher, then runs `then` once it has finished closing. */
  onClose: (then?: () => void) => void;
}) {
  const shell = useShell();
  const { board } = shell;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const openRoot = useOpenRoot();
  const { theme, setTheme } = useAppearance();
  const [query, setQuery] = useState(initialQuery);
  const { data: people = [] } = useQuery(q.mentionables(board));
  const search = useMessageSearch(board, query);
  const { data: activity } = useQuery(activityQuery(board, undefined));
  const listMaxHeight = useListMaxHeight();
  // The task open in the right panel when the switcher opened, if you may change it.
  const [task] = useState(openTask);
  // Whether that task's panel shows Send to agent, read once as the switcher opens.
  const [sendable] = useState(sendMenuAvailable);
  // How many tasks are selected on the page when the switcher opened (features/tasks/selection).
  const [selected] = useState(() =>
    selectionMenus() ? useSelectionStore.getState().selection.ids.length : 0,
  );
  const groups = buildSwitcherGroups({
    query,
    channels: shell.sidebar.channels,
    people,
    messages: search.results,
    recent: pickRecentRoots(activity?.rows ?? []),
    task: task?.id ?? null,
    sendable: Boolean(task) && sendable,
    selected,
  });

  const openPage = (page: SwitcherPage) => {
    if (page === "activity") void navigate({ to: "/board/$board", params: { board } });
    if (page === "inbox") void navigate({ to: "/board/$board/inbox", params: { board } });
    if (page === "tasks") void navigate({ to: "/board/$board/tasks", params: { board } });
    if (page === "settings") void navigate({ to: "/settings" });
  };
  const runAction = (action: SwitcherAction) => {
    if (action === "new-channel") shell.openCreateChannel();
    if (action === "browse-channels") openBrowseChannels();
    if (action === "new-task") shell.openNewTask();
    if (action === "files") shell.openFiles("all");
    if (action === "new-message") void navigate({ to: NEW_DIRECT_ROUTE, params: { board } });
    if (action === "direct-messages") void navigate({ to: DIRECT_LIST_ROUTE, params: { board } });
    if (action === "change-theme") setTheme(nextTheme(theme));
    if (action === "shortcuts") shell.openShortcuts();
  };
  // A menu opens once the switcher has finished closing (QuickSwitcher's afterClose).
  const runTaskAction = (action: SwitcherTaskAction) => {
    if (!task) {
      onClose();
      return;
    }
    if (action === "task-copy-link") {
      onClose();
      void copyWithToast(taskLink(task.board, task.id), `Copied the link to #${task.id}`);
      return;
    }
    if (action === "task-send") {
      onClose(() => openSendMenu());
      return;
    }
    if (action === "task-assign-me") {
      onClose();
      runOnOpenTask((handlers) => handlers.assignToMe());
      return;
    }
    onClose(() => runOnOpenTask((handlers) => handlers.openMenu(TASK_ACTION_MENUS[action])));
  };
  const run = (item: SwitcherItem) => {
    if (item.kind === "task-action") {
      runTaskAction(item.action);
      return;
    }
    if (item.kind === "selection-action") {
      const menu = item.menu;
      onClose(() => selectionMenus()?.(menu));
      return;
    }
    onClose();
    switch (item.kind) {
      case "recent": {
        const data = queryClient.getQueryData<ThreadData>(
          q.thread(board, Number(item.root.id)).queryKey,
        );
        openRoot(board, data?.root ?? item.root);
        return;
      }
      case "channel":
        void navigate({ to: "/board/$board/c/$", params: { board, _splat: item.channel.path } });
        return;
      case "thread": {
        const data = queryClient.getQueryData<ThreadData>(q.thread(board, item.number).queryKey);
        if (data) openRoot(board, data.root);
        else void navigate({ to: ".", search: threadSearch(item.number) });
        return;
      }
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
      case "root": {
        const { root, id, channel } = item.result;
        openRoot(board, { id: root, channel }, id === root ? undefined : id);
        return;
      }
      case "message": {
        // Your conversation with them when there is one, else New message with them filled in.
        const { person } = item;
        const self = person.principal === shell.me.principal;
        void queryClient
          .fetchQuery(directQueries.find(self ? [] : [person.handle]))
          .catch(() => null)
          .then((found) =>
            navigate(
              found
                ? { to: DIRECT_ROUTE, params: { board, key: found.key } }
                : { to: NEW_DIRECT_ROUTE, params: { board }, search: { to: person.handle } },
            ),
          );
        return;
      }
      case "direct": {
        const { board: key, id } = item.result;
        if (key)
          void navigate({ to: DIRECT_ROUTE, params: { board, key }, search: { m: Number(id) } });
        return;
      }
      case "action":
        runAction(item.action);
        return;
    }
  };

  // The spinner sits on the first group the server's results fill.
  const searchGroup = groups.find(
    (group) => group.value === "threads" || group.value === "tasks" || group.value === "direct",
  )?.value;
  const typed = query.trim().length > 0;
  // One page of hits shows; when the server found more, a line under the list says how many,
  // and the list gives up its height so the popup still ends on a whole row. While the next
  // query loads, the count on screen is the last query's, so the line says nothing.
  const cut =
    groups.length > 0 && !search.pending
      ? searchCutText(search.results.length, search.total, search.totalCapped)
      : null;
  const listHeight = listMaxHeight - (cut ? SWITCHER_CUT_HEIGHT : 0);
  const listWrapper = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () => fitSwitcherList(listWrapper.current, listHeight, groups),
    [groups, listHeight],
  );
  return (
    <CommandPaletteContent
      items={groups}
      mode="none"
      onValueChange={(next, details) => {
        if (details.reason !== "item-press") setQuery(next);
      }}
      value={query}
      inputProps={{
        "aria-label": "Search",
        placeholder: "Search channels, threads, tasks and people…",
      }}
      panelSize="fill"
      footerActionLabel="Open"
      footerTrailing={
        <span className="hidden shrink-0 sm:inline">Find an item by number: #17</span>
      }
    >
      {groups.length > 0 ? (
        <div className="flex min-h-0 flex-col" ref={listWrapper}>
          <CommandList scrollAreaClassName="min-h-0 max-h-[inherit]">
            {groups.map((group, index) => (
              // Owned layout keeps the model's 8px gap, 36px heading and 32px rows (taller when
              // a row wraps: fitSwitcherList measures them).
              <div
                className={index > 0 ? "mt-2" : undefined}
                data-switcher-group=""
                key={group.value}
              >
                <CommandGroup items={group.items}>
                  <div className="flex h-9 items-center" data-switcher-label="">
                    <CommandGroupLabel>
                      <span className="flex items-center gap-1.5">
                        {group.label}
                        {search.pending && group.value === searchGroup ? (
                          <Spinner aria-hidden className="size-3" />
                        ) : null}
                      </span>
                    </CommandGroupLabel>
                  </div>
                  <CommandCollection>
                    {(item: SwitcherItem) => (
                      <CommandItem
                        data-switcher-row=""
                        key={item.value}
                        onClick={() => run(item)}
                        onMouseDown={(event) => event.preventDefault()}
                        value={item.value}
                      >
                        <div className="flex min-h-5 min-w-0 flex-1 items-center gap-2 text-sm">
                          <SwitcherRow board={board} item={item} query={query} />
                        </div>
                      </CommandItem>
                    )}
                  </CommandCollection>
                </CommandGroup>
              </div>
            ))}
          </CommandList>
        </div>
      ) : null}
      <div className="shrink-0">
        {typed ? <SearchCutNote text={cut} /> : null}
        <SearchStatus
          empty={groups.length === 0}
          failed={search.failed}
          pending={search.pending && search.results.length === 0}
          query={typed ? query.trim() : ""}
        />
      </div>
    </CommandPaletteContent>
  );
}

/**
 * "20 of 57 matches shown.", read out politely. The status line stays mounted, empty,
 * while a query is typed, and the text fills it: screen readers skip a live region that appears
 * with its text, so the count is read the first time too. The hint to narrow the search leaves
 * the line at phone width, so the count always fits.
 */
export function SearchCutNote({ text }: { text: string | null }) {
  return (
    <p
      className={
        text
          ? "h-8 truncate border-t border-border/60 px-4 text-muted-foreground text-xs leading-8"
          : "sr-only"
      }
      data-search-cut=""
      role="status"
    >
      {text ? (
        <>
          {text}
          <span className="max-sm:hidden"> Add a word to narrow the search.</span>
        </>
      ) : null}
    </p>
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
        Search failed. Try again in a moment.
      </p>
    );
  }
  if (pending) {
    return (
      <p className="px-4 py-3 text-muted-foreground text-sm" role="status">
        Searching threads and tasks…
      </p>
    );
  }
  if (empty && query) {
    return (
      <div className="flex flex-col gap-1 py-10 text-center text-sm" role="status">
        <p className="text-muted-foreground">Nothing matches “{query}”.</p>
        <SearchLanguageHint />
      </div>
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
  files: FilesIcon,
  "new-message": SquarePenIcon,
  "direct-messages": MessagesSquareIcon,
  "change-theme": SunMoonIcon,
  shortcuts: KeyboardIcon,
} as const;

const TASK_ACTION_MENUS = {
  "task-status": "status",
  "task-priority": "priority",
  "task-assign": "assignee",
  "task-label": "labels",
} as const satisfies Record<
  Exclude<SwitcherTaskAction, "task-assign-me" | "task-copy-link" | "task-send">,
  TaskMenu
>;

const SELECTION_ACTION_ICONS = {
  status: CircleDotIcon,
  priority: SignalHighIcon,
  assignee: UserIcon,
  labels: TagIcon,
} as const satisfies Record<TaskMenu, unknown>;

const TASK_ACTION_ICONS = {
  "task-status": CircleDotIcon,
  "task-priority": SignalHighIcon,
  "task-assign": UserIcon,
  "task-assign-me": UserRoundCheckIcon,
  "task-label": TagIcon,
  "task-send": BotIcon,
  "task-copy-link": LinkIcon,
} as const;

function SwitcherRow({ board, item, query }: { board: string; item: SwitcherItem; query: string }) {
  const { theme } = useAppearance();
  const mac = useIsMac();
  switch (item.kind) {
    case "recent":
      return <RecentRow board={board} root={item.root} />;
    case "channel": {
      const { channel } = item;
      return (
        <>
          <ChannelIcon
            className="size-4"
            kind={channel.kind}
            openTo={channel.openTo}
            visibility={channel.visibility}
          />
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              (channel.unread || channel.mentions > 0) && "font-semibold text-foreground",
            )}
          >
            {channel.path}
          </span>
          {channel.mentions > 0 ? (
            <CountBadge
              count={channel.mentions}
              label={`${channel.mentions} unread ${channel.mentions === 1 ? "mention" : "mentions"}`}
            />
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
          ) : person.kind === "agent" ? (
            <AgentTag className="shrink-0" />
          ) : (
            <Chip size="sm" tone="neutral">
              Service
            </Chip>
          )}
          <CommandShortcut>
            {person.kind === "person" ? `Tasks assigned to ${person.name}` : "Assigned tasks"}
          </CommandShortcut>
        </>
      );
    }
    case "root":
      return <SearchResultRow query={query} result={item.result} />;
    case "message": {
      const { person } = item;
      return (
        <>
          <MessageCircleIcon aria-hidden className="size-4" />
          <span className="min-w-0 truncate">Message {person.name}</span>
          <span className="shrink-0 text-muted-foreground text-xs">@{person.handle}</span>
        </>
      );
    }
    case "direct":
      return <DirectHitRow result={item.result} />;
    case "action": {
      const Icon = ACTION_ICONS[item.action];
      return (
        <>
          <Icon aria-hidden className="size-4" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.action === "change-theme" ? (
            <CommandShortcut>
              {themeLabel(theme)} → {themeLabel(nextTheme(theme))}
            </CommandShortcut>
          ) : null}
        </>
      );
    }
    case "selection-action": {
      const Icon = SELECTION_ACTION_ICONS[item.menu];
      return (
        <>
          <Icon aria-hidden className="size-4" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          <CommandShortcut>{item.key}</CommandShortcut>
        </>
      );
    }
    case "task-action": {
      if (item.action === "task-send") return <SendActionRow keys={item.keys} label={item.label} />;
      const Icon = TASK_ACTION_ICONS[item.action];
      return (
        <>
          <Icon aria-hidden className="size-4" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.key ? (
            <CommandShortcut>{item.key}</CommandShortcut>
          ) : item.keys ? (
            <CommandShortcut>{shortcutText(item.keys, mac)}</CommandShortcut>
          ) : null}
        </>
      );
    }
  }
}

/**
 * Send to agent… in the same state as the header's button: for a person with no machine, or none
 * signed in, its label is muted and the reason shows before the shortcut, which still opens the
 * Send menu, as choosing the row does. The menu says the same and links to Settings → Machines.
 */
export function SendActionRow({
  label,
  keys,
}: {
  label: string;
  keys: readonly string[] | undefined;
}) {
  const mac = useIsMac();
  const availability = useQuery(availabilityQuery()).data;
  const block = availability ? sendBlock(availability) : null;
  // The row says the reason in its short form, which fits beside the label at every width; the
  // full sentence is its title, and the Send menu that choosing the row opens says it with its link.
  return (
    <>
      <BotIcon aria-hidden className="size-4" />
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cn("truncate", block ? "shrink-0 text-muted-foreground" : "min-w-0 flex-1")}
        >
          {label}
        </span>
        {block ? (
          <span
            className="min-w-0 flex-1 truncate text-right text-muted-foreground text-xs"
            data-send-reason=""
            title={block.text}
          >
            {block.short ?? block.text}
          </span>
        ) : null}
      </span>
      {keys ? (
        // A phone has no use for the key hint, and it would leave the reason no room.
        <span className="ms-auto max-sm:hidden">
          <CommandShortcut>{shortcutText(keys, mac)}</CommandShortcut>
        </span>
      ) : null}
    </>
  );
}

/** "#12", with the thread's title once it loads. */
function ThreadRow({ board, number }: { board: string; number: number }) {
  // The whole thread loads for its title, once per number typed: let the ones typed past go.
  const { data, isError } = useQuery({ ...q.thread(board, number), gcTime: 5_000 });
  const meta = data
    ? itemMeta({
        id: data.root.id,
        channel: data.root.channel,
        kind: data.root.channel === null ? "task" : "thread",
      })
    : `Item #${number}`;
  return (
    <>
      {data?.root.channel === null ? (
        data.root.task ? (
          <TaskStatusGlyph status={data.root.task.status} className="size-4" />
        ) : (
          <ListTodoIcon aria-hidden className="size-4 text-muted-foreground" />
        )
      ) : (
        <MessagesSquareIcon aria-hidden className="size-4 text-muted-foreground" />
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-normal",
          data ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {data
          ? rootTitle(data.root)
          : isError
            ? "No thread or task with this number"
            : "Open thread or task"}
      </span>
      <span
        className="w-28 shrink-0 truncate text-right text-xs text-muted-foreground tabular-nums"
        title={meta}
      >
        {meta}
      </span>
    </>
  );
}

function RecentRow({ board, root }: { board: string; root: RecentRoot }) {
  const { data } = useQuery(
    activityTitleQuery(board, root.id, root.channel === null && !root.status ? null : root.title),
  );
  const state = data?.root.task?.status ?? root.status;
  const channel = data ? data.root.channel : root.channel;
  const meta = itemMeta({ id: root.id, channel, kind: channel === null ? "task" : "thread" });
  const title = data
    ? rootTitle(data.root)
    : (root.title ?? `Open ${channel === null ? "task" : "thread"}`);
  return (
    <>
      {state ? (
        <TaskStatusGlyph status={state} className="size-4" />
      ) : channel === null ? (
        <ListTodoIcon aria-hidden className="size-4 text-muted-foreground" />
      ) : (
        <MessagesSquareIcon aria-hidden className="size-4 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span
        className="w-28 shrink-0 truncate text-right text-xs text-muted-foreground tabular-nums"
        title={meta}
      >
        {meta}
      </span>
    </>
  );
}

/** "Direct message · Maya, Toan" and the matching text. */
function DirectHitRow({ result }: { result: SearchResult }) {
  const shell = useShell();
  const conversation = useDirectConversations().find((c) => c.key === result.board);
  const names = conversation
    ? conversationName(conversation, shell.me.principal)
    : "Direct message";
  return (
    <>
      <MessageCircleIcon aria-hidden className="size-4" />
      <span className="min-w-0 flex-1 truncate">{result.excerpt}</span>
      <CommandShortcut>Direct message · {names}</CommandShortcut>
    </>
  );
}
