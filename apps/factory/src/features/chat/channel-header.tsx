// The channel page's header. The breadcrumb ("main / # eng / backend") ends in the channel's
// title, which is also its menu (settings, copy link, mark as read), as a thread title is in
// T3 Code. The right side keeps one action, search inside the channel, before the shell's panel
// toggles.
// After t3code@cba2f06 apps/web/src/components/chat/ChatHeader.tsx (the title as a menu
// trigger with a chevron on hover) and apps/web/src/components/WorkspacePageHeader.tsx callers.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input-group";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCheckIcon, ChevronDownIcon, LinkIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Avatar } from "~/components/avatar";
import { appOrigin } from "~/components/message-text";
import type { PageCrumb } from "~/components/page";
import { q } from "~/data/queries";
import { useMarkChannelRead } from "~/data/read-state";
import { openChannelSettings } from "~/features/channels/channel-dialogs-store";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { chatQueries, type SearchResult, useActorNames } from "~/features/chat/queries";
import { actorParts, errorText } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { formatAgo, useTimeZone } from "~/lib/time";

/** The search runs from this many characters. */
const MIN_SEARCH = 2;

type Visibility = "public" | "private";

/** "eng/backend" as an address path: each part encoded, the slashes kept. */
export function channelPathParam(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/** The channel's address, for "Copy link". */
export function channelUrl(board: string, channel: string): string {
  return `${appOrigin()}/board/${encodeURIComponent(board)}/c/${channelPathParam(channel)}`;
}

/** "# eng", or a lock and "eng" for a private channel. Later parts carry no "#". */
function crumbLabel(part: string, first: boolean, visibility: Visibility | undefined): ReactNode {
  if (visibility === "private") {
    return (
      <span className="inline-flex min-w-0 items-center gap-1">
        {/* The icon says "private" to screen readers; the comma keeps it apart from the name. */}
        <ChannelIcon className="size-3.5" visibility="private" />
        <span className="min-w-0 truncate">
          <span className="sr-only">, </span>
          {part}
        </span>
      </span>
    );
  }
  return first ? `# ${part}` : part;
}

/**
 * "main / # eng / backend": the board, then each part of the channel path. A part links back
 * only when it is a channel of its own. The last part is the page title and opens the channel's
 * menu, once the channel has loaded.
 */
export function useChannelCrumbs(board: string, channel: string): PageCrumb[] {
  const { data: visibilities } = useQuery({
    ...q.sidebar(board),
    select: (sidebar) =>
      new Map(sidebar.channels.map((row) => [row.path, row.visibility ?? "public"] as const)),
  });
  const { data: info } = useQuery(q.channelInfo(board, channel));
  const parts = channel.split("/").filter(Boolean);
  const crumbs: PageCrumb[] = [
    { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
  ];
  parts.forEach((part, index) => {
    const path = parts.slice(0, index + 1).join("/");
    const last = index === parts.length - 1;
    const visibility = last && info ? info.membership.visibility : visibilities?.get(path);
    crumbs.push({
      key: `c:${path}`,
      label: crumbLabel(part, index === 0, visibility),
      link:
        !last && visibilities?.has(path) ? (
          <Link params={{ board, _splat: path }} to="/board/$board/c/$" />
        ) : undefined,
      ...(last && info
        ? {
            renderTitle: (title: ReactNode) => (
              <ChannelTitleMenu
                board={board}
                channel={channel}
                visibility={info.membership.visibility}
              >
                {title}
              </ChannelTitleMenu>
            ),
          }
        : {}),
    });
  });
  return crumbs;
}

export function ChannelHeaderActions({ board, channel }: { board: string; channel: string }) {
  return <ChannelSearch board={board} channel={channel} />;
}

/** The channel's title as a menu button: settings, copy link and mark as read. */
function ChannelTitleMenu({
  board,
  channel,
  visibility,
  children,
}: {
  board: string;
  channel: string;
  visibility: Visibility;
  children: ReactNode;
}) {
  const markChannelRead = useMarkChannelRead();
  const { data: row } = useQuery({
    ...q.sidebar(board),
    select: (sidebar) => sidebar.channels.find((item) => item.path === channel) ?? null,
  });
  const lastRoot = row?.lastRootN ?? null;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(channelUrl(board, channel));
      toastManager.add({ type: "success", title: "Link copied" });
    } catch (error) {
      toastManager.add({ type: "error", title: "Couldn't copy", description: errorText(error) });
    }
  };
  return (
    <Menu>
      <SharedTooltipTrigger
        label={visibility === "private" ? channel : `# ${channel}`}
        render={
          <MenuTrigger
            render={
              <button
                className="group/thread-title inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                type="button"
              />
            }
          />
        }
      >
        {children}
        <ChevronDownIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
        />
      </SharedTooltipTrigger>
      <MenuPopup align="start" className="min-w-52">
        <MenuItem onClick={() => openChannelSettings(channel)}>
          <SettingsIcon aria-hidden="true" />
          Channel settings…
        </MenuItem>
        <MenuItem onClick={() => void copyLink()}>
          <LinkIcon aria-hidden="true" />
          Copy channel link
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          disabled={!row?.unread || lastRoot === null}
          onClick={() => {
            if (lastRoot !== null) {
              markChannelRead({ board, channel, through: lastRoot, explicit: true });
            }
          }}
        >
          <CheckCheckIcon aria-hidden="true" />
          Mark as read
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function ChannelSearch({ board, channel }: { board: string; channel: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [query] = useDebouncedValue(text.trim(), { wait: 250 });
  const enabled = open && query.length >= MIN_SEARCH;
  // Skipped (no subscription at all) while closed or too short to search.
  const results = useQuery({
    ...chatQueries.channelSearch(board, channel, enabled ? query : null),
    placeholderData: keepPreviousData,
  });
  const label = `Search # ${channel}`;

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <SharedTooltipTrigger
        label={label}
        render={
          <PopoverTrigger
            render={
              <Button aria-label={label} size="icon-sm" type="button" variant="ghost-muted" />
            }
          />
        }
      >
        <SearchIcon aria-hidden="true" />
      </SharedTooltipTrigger>
      <PopoverPopup align="end" className="w-[min(26rem,calc(100vw-2rem))]" padding="none">
        <div className="flex flex-col">
          <div className="border-b p-2">
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label={label}
                autoFocus
                onChange={(event) => setText(event.target.value)}
                placeholder={label}
                type="search"
                value={text}
              />
              {results.isFetching ? (
                <InputGroupAddon align="inline-end">
                  <Spinner className="size-3.5" />
                </InputGroupAddon>
              ) : null}
            </InputGroup>
          </div>
          <div className="max-h-96 overflow-y-auto p-1" role="list">
            {!enabled ? (
              <p className="px-3 py-6 text-center text-muted-foreground text-sm">
                Type at least {MIN_SEARCH} letters to search this channel.
              </p>
            ) : results.isError ? (
              <p className="px-3 py-6 text-center text-destructive-foreground text-sm">
                {errorText(results.error)}
              </p>
            ) : results.data === undefined ? null : results.data.length === 0 ? (
              <p className="px-3 py-6 text-center text-muted-foreground text-sm">
                Nothing in # {channel} matches “{query}”.
              </p>
            ) : (
              results.data.map((result) => (
                <SearchResultRow key={result.id} onPick={() => setOpen(false)} result={result} />
              ))
            )}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function SearchResultRow({ result, onPick }: { result: SearchResult; onPick: () => void }) {
  const zone = useTimeZone();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const names = useActorNames();
  const isRoot = result.root === result.id;
  const name = names.get(result.author.actor) ?? actorParts(result.author.actor).name;
  return (
    <Link
      className="flex gap-2.5 rounded-md px-2 py-2 outline-none hover:bg-accent focus-visible:bg-accent"
      onClick={onPick}
      role="listitem"
      search={
        isRoot
          ? (prev: Record<string, unknown>) => ({
              ...prev,
              thread: undefined,
              message: Number(result.id),
            })
          : threadSearch(result.root, result.id)
      }
      to="."
    >
      <Avatar actor={result.author.actor} className="mt-0.5" size="sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2 text-xs">
          <span className="truncate font-medium text-foreground">{name}</span>
          <span className="shrink-0 text-muted-foreground" suppressHydrationWarning>
            {formatAgo(result.createdAt, now, zone)}
          </span>
        </span>
        {isRoot ? null : (
          <span className="truncate text-2xs text-muted-foreground">
            in thread {result.rootTitle}
          </span>
        )}
        <span className="line-clamp-2 text-foreground/90 text-sm">{result.excerpt}</span>
      </span>
    </Link>
  );
}
