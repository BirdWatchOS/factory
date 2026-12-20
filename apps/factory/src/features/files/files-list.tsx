// The Files list, in the right panel: the files of one channel, of one task, or every file the
// person can read on the board (the stand-in for a later has:file search). Opened from the
// channel's top bar, the channel details' Files section, a task's "Show all" and Mod+K's Files.
// A toolbar narrows it: This channel or All channels (on a channel page), a name filter, kind
// chips, who shared it and the sort. Rows open the file (images in the viewer, with the listed
// images as the gallery); Open in thread swaps the panel for the thread with the message
// flashed, and the thread's Back brings the list back with its filters and scroll
// (files-list-store.ts, shell/files-panel.ts). The Images filter shows a grid of thumbnails. It
// loads 50 more as the end comes near; arrow keys move between rows.
import { PanelHeader } from "~/shell/panel-header";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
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
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowDownUpIcon, ArrowLeftIcon, FilesIcon, SearchIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from "react";

import { authorDisplay } from "~/components/actor-name";
import { ErrorState } from "~/components/error-state";
import { ActorCombobox } from "~/components/pickers/actor-combobox";
import { RowSkeleton } from "~/components/row-skeleton";
import { q, useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { errorCode } from "~/lib/board";
import { taskSearch } from "~/lib/navigation";
import { useNavigate } from "~/lib/router";
import { type FilesScope, useShell } from "~/shell/shell-context";
import { SHORTCUTS, shortcutText, useIsMac } from "~/shell/shortcuts";

import { FILE_ITEM, FILE_ITEM_MAIN, FileRowItem, FileTile } from "./file-row";
import {
  emptyText,
  gridColumns,
  KIND_CHIPS,
  MISSING_SCOPE_CODES,
  missingScopeText,
  nextIndex,
  scopeLabel,
  sharedByOptions,
  SORT_LABELS,
  SORTS,
} from "./files-list-model";
import {
  clearFilesFilters,
  type FilesKind,
  type FilesSort,
  hasFilters,
  rememberFilesScroll,
  setFilesFilters,
  useFilesListView,
} from "./files-list-store";
import { openViewer } from "./media-viewer-store";
import {
  type FileRow,
  filesListQuery,
  galleryIndexes,
  galleryOf,
  listFilesArgs,
  rowsOf,
} from "./queries";

/** How close to the end (px) the next page starts loading. */
const LOAD_AHEAD_PX = 400;

export function FilesList({
  board,
  scope,
  onClose,
}: {
  board: string;
  scope: FilesScope;
  onClose: () => void;
}) {
  const filters = useFilesListView((state) => state.filters);
  const [q] = useDebouncedValue(filters.q, { wait: 200 });
  const args = listFilesArgs(board, scope, { ...filters, q });
  const list = useInfiniteQuery({ ...filesListQuery(args), placeholderData: keepPreviousData });
  const rows = rowsOf(list.data?.pages);
  const missing = list.isError && MISSING_SCOPE_CODES.has(errorCode(list.error) ?? "");

  const scroller = useRef<HTMLDivElement>(null);
  // Back from a thread the list opened: the pages are still cached, so the old place exists.
  useLayoutEffect(() => {
    const node = scroller.current;
    if (node) node.scrollTop = useFilesListView.getState().scrollTop;
  }, []);
  // A new filter or scope starts at the top.
  const argsKey = JSON.stringify(args);
  const shownKey = useRef(argsKey);
  useEffect(() => {
    if (shownKey.current === argsKey) return;
    shownKey.current = argsKey;
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [argsKey]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <FilesHeader onClose={onClose} scope={scope} />
      <FilesToolbar board={board} scope={scope} />
      <div
        className="header-scroll-fade min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => rememberFilesScroll(event.currentTarget.scrollTop)}
        ref={scroller}
      >
        {missing ? (
          <p className="p-4 text-muted-foreground text-sm" role="status">
            {missingScopeText(scope)}
          </p>
        ) : list.isError && list.data === undefined ? (
          <ErrorState
            className="py-8"
            error={list.error}
            onRetry={() => void list.refetch()}
            title="Couldn't load files"
          />
        ) : list.data === undefined ? (
          <RowSkeleton className="px-2" count={4} label="Loading files" />
        ) : rows.length === 0 ? (
          <FilesEmpty filtered={hasFilters(filters)} scope={scope} />
        ) : filters.kind === "image" ? (
          <ImageGrid rows={rows} />
        ) : (
          <FileRows rows={rows} showPlace={scope === "all"} />
        )}
        {list.hasNextPage ? (
          // A new page mounts a new watcher, in case the end is still near.
          <NextPage
            key={list.data?.pages.length ?? 0}
            loading={list.isFetchingNextPage}
            onNear={() => {
              if (!list.isFetchingNextPage) void list.fetchNextPage();
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export default FilesList;

function FilesHeader({ scope, onClose }: { scope: FilesScope; onClose: () => void }) {
  const mac = useIsMac();
  const navigate = useNavigate();
  const task = scope !== "all" && "task" in scope ? scope.task : null;
  return (
    <PanelHeader>
      {task !== null ? (
        <SharedTooltipTrigger
          label={`Back to task #${task}`}
          render={
            <Button
              aria-label={`Back to task #${task}`}
              className="-ms-2 shrink-0"
              onClick={() => void navigate({ to: ".", search: taskSearch(task) })}
              size="icon-sm"
              type="button"
              variant="ghost"
            />
          }
        >
          <ArrowLeftIcon aria-hidden />
        </SharedTooltipTrigger>
      ) : null}
      <h2 className="flex min-w-0 flex-1 items-baseline gap-1.5 font-semibold text-sm">
        Files
        <span className="min-w-0 truncate font-normal text-muted-foreground">
          {scopeLabel(scope)}
        </span>
      </h2>
      <SharedTooltipTrigger
        label={
          <span className="flex items-center gap-2">
            Close panel <Kbd>{shortcutText(SHORTCUTS.escape.keys, mac)}</Kbd>
          </span>
        }
        render={
          <Button aria-label="Close panel" onClick={onClose} size="icon-sm" variant="ghost-muted" />
        }
      >
        <XIcon aria-hidden className="size-4" />
      </SharedTooltipTrigger>
    </PanelHeader>
  );
}

function FilesToolbar({ board, scope }: { board: string; scope: FilesScope }) {
  const shell = useShell();
  const me = useMe();
  const filters = useFilesListView((state) => state.filters);
  const { data: mentionables } = useQuery(q.mentionables(board));
  const actors = sharedByOptions(mentionables ?? [], me);
  // The switch shows on a channel page, for its own files or all of them.
  const here = shell.channel;
  const switchable =
    here !== null && (scope === "all" || ("channel" in scope && scope.channel === here));
  return (
    <div className="flex shrink-0 flex-col gap-2 px-4 pb-2">
      {switchable ? (
        <ToggleGroup
          aria-label="Where"
          onValueChange={(value) => {
            const next = value[0];
            if (next === "channel" && scope === "all") {
              shell.openFiles({ channel: here }, { keepFilters: true });
            } else if (next === "all" && scope !== "all") {
              shell.openFiles("all", { keepFilters: true });
            }
          }}
          value={[scope === "all" ? "all" : "channel"]}
          variant="segmented"
        >
          <Toggle value="channel">This channel</Toggle>
          <Toggle value="all">All channels</Toggle>
        </ToggleGroup>
      ) : null}
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Filter by name"
          maxLength={100}
          onChange={(event) => setFilesFilters({ q: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Escape" && filters.q) {
              event.preventDefault();
              event.stopPropagation();
              setFilesFilters({ q: "" });
            }
          }}
          placeholder="Filter by name"
          size="sm"
          type="search"
          value={filters.q}
        />
      </InputGroup>
      <ToggleGroup
        aria-label="Kind"
        className="max-w-full shrink-0 overflow-x-auto"
        onValueChange={(value) => {
          const next = value[0];
          if (next === undefined) return;
          setFilesFilters({ kind: next === "all" ? null : (next as FilesKind) });
        }}
        value={[filters.kind ?? "all"]}
        variant="segmented"
      >
        {KIND_CHIPS.map(({ kind, label }) => (
          <Toggle className="shrink-0" key={kind ?? "all"} value={kind ?? "all"}>
            {label}
          </Toggle>
        ))}
      </ToggleGroup>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <ActorCombobox
          actors={actors}
          className="max-w-56"
          clearLabel="Anyone"
          label="Shared by"
          onChange={(by) => setFilesFilters({ by })}
          placeholder="Shared by anyone"
          value={filters.by}
        />
        <SortMenu sort={filters.sort} />
      </div>
    </div>
  );
}

function SortMenu({ sort }: { sort: FilesSort }) {
  const label = `Sort: ${SORT_LABELS[sort]}`;
  return (
    <Menu>
      <SharedTooltipTrigger
        label="Sort"
        render={
          <MenuTrigger
            render={<Button aria-label={label} size="xs" type="button" variant="outline" />}
          />
        }
      >
        <ArrowDownUpIcon aria-hidden="true" className="size-3.5" />
        {SORT_LABELS[sort]}
      </SharedTooltipTrigger>
      <MenuPopup align="end" className="w-44">
        <MenuGroup>
          <MenuGroupLabel>Sort</MenuGroupLabel>
          <MenuRadioGroup
            onValueChange={(next: FilesSort) => setFilesFilters({ sort: next })}
            value={sort}
          >
            {SORTS.map((option) => (
              <MenuRadioItem closeOnClick key={option} value={option}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{SORT_LABELS[option]}</span>
                  <MenuRadioItemIndicator className="ms-auto" />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function FilesEmpty({ scope, filtered }: { scope: FilesScope; filtered: boolean }) {
  const text = filtered
    ? { title: "No files match.", description: "Try another name, kind or person." }
    : emptyText(scope);
  return (
    <Empty className="my-8" size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FilesIcon />
        </EmptyMedia>
        <EmptyTitle>{text.title}</EmptyTitle>
        <EmptyDescription>{text.description}</EmptyDescription>
      </EmptyHeader>
      {filtered ? (
        <EmptyContent>
          <Button onClick={clearFilesFilters} size="sm" variant="outline">
            Clear filters
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

/** Arrow keys move between items (rows, or tiles of a grid); Home and End go to the ends. */
function moveFocus(event: KeyboardEvent<HTMLElement>, grid: boolean): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target as HTMLElement;
  const item = target.closest(`[${FILE_ITEM}]`);
  if (!item) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(`[${FILE_ITEM}]`)];
  const columns = grid ? gridColumns(items.map((each) => each.offsetTop)) : 1;
  const next = nextIndex(event.key, items.indexOf(item as HTMLElement), items.length, columns);
  if (next === null) return;
  event.preventDefault();
  items[next]?.querySelector<HTMLElement>(`[${FILE_ITEM_MAIN}]`)?.focus();
}

function FileRows({ rows, showPlace }: { rows: readonly FileRow[]; showPlace: boolean }) {
  const shell = useShell();
  const names = useActorNames();
  const gallery = galleryOf(rows);
  const indexes = galleryIndexes(rows);
  return (
    <ul
      aria-label="Files"
      className="flex flex-col px-2 pb-3"
      onKeyDown={(event) => moveFocus(event, false)}
    >
      {rows.map((row, at) => {
        const index = indexes[at] ?? -1;
        return (
          <FileRowItem
            download
            image={index >= 0}
            key={`${row.file.id}:${row.message.id}`}
            names={names}
            onOpenImage={(opener) => openViewer(gallery, index, opener)}
            onOpenInThread={() => shell.openFromFiles(row.message)}
            row={row}
            showPlace={showPlace}
          />
        );
      })}
    </ul>
  );
}

function ImageGrid({ rows }: { rows: readonly FileRow[] }) {
  const names = useActorNames();
  const gallery = galleryOf(rows);
  const indexes = galleryIndexes(rows);
  return (
    <ul
      aria-label="Images"
      className="grid grid-cols-[repeat(auto-fill,6rem)] gap-1.5 px-4 pb-3"
      onKeyDown={(event) => moveFocus(event, true)}
    >
      {rows.map((row, at) => {
        const index = indexes[at] ?? -1;
        const by = authorDisplay(row.message.author.actor, names).name;
        return (
          <FileTile
            image={index >= 0}
            key={`${row.file.id}:${row.message.id}`}
            label={`Open image ${row.file.name}, ${index + 1} of ${gallery.length}, shared by ${by}`}
            onOpenImage={(opener) => openViewer(gallery, index, opener)}
            row={row}
          />
        );
      })}
    </ul>
  );
}

/** The end of the loaded rows: loads the next page once it comes within LOAD_AHEAD_PX. */
function NextPage({ loading, onNear }: { loading: boolean; onNear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const near = useRef(onNear);
  useLayoutEffect(() => {
    near.current = onNear;
  });
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) near.current();
      },
      { root: node.parentElement, rootMargin: `0px 0px ${LOAD_AHEAD_PX}px 0px` },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="flex h-10 items-center justify-center" ref={ref}>
      {loading ? <Spinner aria-label="Loading more files" className="size-4" /> : null}
    </div>
  );
}
