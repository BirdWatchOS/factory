// The channel page's header. The breadcrumb ("main / #eng/backend") ends in the channel's
// title, which is also its menu (settings, copy link, mark as read), as a thread title is in
// T3 Code. Channel search and the Files button (the channel's Files list in the right panel) sit
// before the shell's panel toggles; members appear in the content header.
// After t3code@cba2f06 apps/web/src/components/chat/ChatHeader.tsx (the title as a menu
// trigger with a chevron on hover) and apps/web/src/components/WorkspacePageHeader.tsx callers.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button, InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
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
  MenuShortcut,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "~/lib/router";
import {
  CheckCheckIcon,
  ChevronDownIcon,
  FilesIcon,
  LinkIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Avatar, AvatarStack } from "~/components/avatar";
import { appOrigin } from "~/components/message-text";
import type { PageCrumb } from "~/components/page";
import { q } from "~/data/queries";
import { useMarkChannelRead } from "~/data/read-state";
import { openChannelSettings } from "~/features/channels/channel-dialogs-store";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { countText } from "~/features/channels/channel-model";
import { channelQueries } from "~/features/channels/queries";
import {
  CHANNEL_SEARCH_LIMIT,
  chatQueries,
  type SearchResult,
  useActorNames,
} from "~/features/chat/queries";
import { SearchLanguageHint } from "~/features/search/search-hint";
import { actorParts, errorText } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { formatAgo, useTimeZone } from "~/lib/time";
import { useShell } from "~/shell/shell-context";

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

export function useChannelCrumbs(board: string, channel: string): PageCrumb[] {
  const { data: row } = useQuery({
    ...q.sidebar(board),
    select: (sidebar) => sidebar.channels.find((item) => item.path === channel),
  });
  const { data: info } = useQuery(q.channelInfo(board, channel));
  const membership = info?.membership ?? row;
  return [
    { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
    {
      key: `c:${channel}`,
      label: (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1 align-top">
          <ChannelIcon visibility={membership?.visibility} openTo={membership?.openTo} />
          <span className="min-w-0 truncate">{channel}</span>
        </span>
      ),
      ...(info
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
    },
  ];
}

export function ChannelHeaderActions({ board, channel }: { board: string; channel: string }) {
  return (
    <>
      <ChannelSearch board={board} channel={channel} />
      <ChannelFilesButton channel={channel} />
    </>
  );
}

/** Opens (or closes) this channel's Files list in the right panel. */
function ChannelFilesButton({ channel }: { channel: string }) {
  const shell = useShell();
  const open =
    shell.panel?.kind === "files" &&
    shell.panel.scope !== "all" &&
    "channel" in shell.panel.scope &&
    shell.panel.scope.channel === channel;
  const label = `Files in #${channel}`;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Toggle
          aria-label={label}
          onPressedChange={(pressed) => {
            if (pressed) shell.openFiles({ channel });
            else shell.closePanel();
          }}
          pressed={open}
          size="sm"
          variant="ghost"
        />
      }
    >
      <FilesIcon aria-hidden="true" className="size-4" />
    </SharedTooltipTrigger>
  );
}

export function ChannelMembersButton({ board, channel }: { board: string; channel: string }) {
  const { data: list } = useQuery(channelQueries.members(board, channel));
  const { data: info } = useQuery(q.channelInfo(board, channel));
  if (!list || !info) return null;
  const count = info.membership.memberCount ?? list.members.length;
  const label =
    info.membership.memberCount === undefined && list.more
      ? `${count.toLocaleString("en-US")}+ members`
      : countText(count, "member");
  // Avatar rings stay opaque: dark hover/pressed is 4% white composited over the canvas.
  return (
    <SharedTooltipTrigger
      label="View channel members"
      render={
        <Button
          aria-label={`${label}, open channel members`}
          className="[--row-bg:var(--background)] [:hover,[data-pressed]]:[--row-bg:var(--accent)] dark:[:hover,[data-pressed]]:[--row-bg:color-mix(in_srgb,var(--background)_96%,var(--color-white))]"
          onClick={() => openChannelSettings(channel, "members")}
          size="compact"
          variant="ghost-muted"
        />
      }
    >
      <AvatarStack actors={list.members.map((member) => member.principal)} showOverflow={false} />
      <span className="tabular-nums max-sm:sr-only">{label}</span>
    </SharedTooltipTrigger>
  );
}

// After t3code@cba2f06 apps/web/src/components/chat/DraftHeroHeadline.tsx (InlineButton picker).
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
        label={`Channel settings for ${visibility === "private" ? channel : `#${channel}`}`}
        render={
          <MenuTrigger
            render={
              <InlineButton
                className="group/thread-title min-w-0 max-w-full shrink"
                tone="picker"
                type="button"
              />
            }
          />
        }
      >
        {children}
        {/* Also shown while the menu is open: the picker's own open underline cannot reach the
            title, which sits in an inline-flex crumb label. */}
        {/* The chevron gives up its room before the name is cut: it is hidden until hover, so on
            a phone (no hover) the name got "# qa-e…" while the room sat empty, once an upload's
            ring took a slot in the top bar. */}
        <span className="flex min-w-0 shrink-[1000] overflow-hidden">
          <ChevronDownIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100 group-data-popup-open/thread-title:opacity-100"
          />
        </span>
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
          <MenuShortcut>Esc</MenuShortcut>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

// After t3code@cba2f06 apps/web/src/components/chat/PanelLayoutControls.tsx (icon sizing).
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
  const label = `Search #${channel}`;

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
        <SearchIcon aria-hidden="true" className="size-4" />
      </SharedTooltipTrigger>
      <PopoverPopup align="end" className="w-[min(26rem,calc(100vw-2rem))]" padding="none">
        <div className="flex flex-col">
          <div className="border-b p-2">
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" className="size-4" />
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
              <div className="flex flex-col gap-1 px-3 py-6 text-center text-sm">
                <p className="text-muted-foreground">
                  Type at least {MIN_SEARCH} letters to search this channel.
                </p>
                <SearchLanguageHint />
              </div>
            ) : results.isError ? (
              <p className="px-3 py-6 text-center text-destructive-foreground text-sm">
                {errorText(results.error)}
              </p>
            ) : results.data === undefined ? null : results.data.length === 0 ? (
              <div className="flex flex-col gap-1 px-3 py-6 text-center text-sm">
                <p className="text-muted-foreground">
                  Nothing in #{channel} matches “{query}”.
                </p>
                <SearchLanguageHint />
              </div>
            ) : (
              results.data
                .slice(0, CHANNEL_SEARCH_LIMIT)
                .map((result) => (
                  <SearchResultRow key={result.id} onPick={() => setOpen(false)} result={result} />
                ))
            )}
          </div>
          {enabled && !results.isError && (results.data?.length ?? 0) > CHANNEL_SEARCH_LIMIT ? (
            // More may match: the search shows only the best ones, and says so.
            <p className="border-t px-3 py-2 text-center text-muted-foreground text-xs">
              Showing the {CHANNEL_SEARCH_LIMIT} best matches. Add words to narrow the search.
            </p>
          ) : null}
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
      search={isRoot ? threadSearch(result.root) : threadSearch(result.root, result.id)}
      to="."
    >
      <Avatar actor={result.author.actor} className="mt-0.5" size="sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {isRoot ? (
          <span className="truncate text-sm font-medium text-foreground">{result.rootTitle}</span>
        ) : null}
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
