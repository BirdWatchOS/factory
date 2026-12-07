// Browse channels: every channel you can see, with its topic and member count, and Join or Open.
// A search box filters the list as you type. Arrow keys move between rows; Enter opens one.
// After t3code@cba2f06 apps/web/src/components/ui/dialog.tsx and
// apps/web/src/components/settings/ArchivedThreadsPanel.tsx (a searchable list of rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import {
  Empty,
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
import { ScrollArea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/scroll-area";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CompassIcon, SearchIcon } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { RowSkeleton } from "~/components/row-skeleton";

import { ChannelIcon } from "./channel-icon";
import { countText, filterBrowseChannels } from "./channel-model";
import { useJoinChannel } from "./mutations";
import { type BrowseChannel, channelQueries } from "./queries";

export function BrowseChannelsDialog({
  board,
  open,
  onOpenChange,
  onOpenChangeComplete,
}: {
  board: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}) {
  return (
    <Dialog
      onOpenChange={onOpenChange}
      open={open}
      {...(onOpenChangeComplete ? { onOpenChangeComplete } : {})}
    >
      <DialogPopup className="flex max-h-[min(40rem,calc(100dvh-3rem))] max-w-xl flex-col">
        <DialogHeader className="pb-3">
          <DialogTitle>Browse channels</DialogTitle>
          <DialogDescription>
            Every channel you can see. Join one to post there and keep it in your sidebar.
          </DialogDescription>
        </DialogHeader>
        <BrowseChannels board={board} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  );
}

function BrowseChannels({ board, onClose }: { board: string; onClose: () => void }) {
  const navigate = useNavigate();
  const listRef = useRef<HTMLUListElement>(null);
  const { data, isPending, isError } = useQuery(channelQueries.browse(board));
  const [query, setQuery] = useState("");
  const shown = data ? filterBrowseChannels(data.channels, query) : [];

  const openChannel = (path: string) => {
    onClose();
    void navigate({ to: "/board/$board/c/$", params: { board, _splat: path } });
  };

  const rows = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-browse-row]") ?? []);
  const focusRow = (index: number) => {
    const all = rows();
    all[Math.max(0, Math.min(index, all.length - 1))]?.focus();
  };
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusRow(0);
    } else if (event.key === "Enter" && shown[0]) {
      event.preventDefault();
      openChannel(shown[0].path);
    }
  };
  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const all = rows();
    const at = all.findIndex((row) => row === document.activeElement);
    if (at === -1) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusRow(at + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (at === 0) document.getElementById(`browse-search-${board}`)?.focus();
      else focusRow(at - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusRow(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusRow(all.length - 1);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-6 pb-3">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search channels"
            autoFocus
            id={`browse-search-${board}`}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search by name or topic"
            type="search"
            value={query}
          />
        </InputGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1 border-t" scrollFade>
        {isPending ? (
          <RowSkeleton className="p-4" count={5} label="Loading channels" />
        ) : isError || !data ? (
          <p className="p-6 text-muted-foreground text-sm" role="alert">
            Channels could not be loaded. Close this and try again.
          </p>
        ) : shown.length === 0 ? (
          <Empty className="py-10" size="compact">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CompassIcon />
              </EmptyMedia>
              <EmptyTitle className="text-sm">
                {query.trim() ? "No channel matches." : "No channels yet."}
              </EmptyTitle>
              <EmptyDescription className="text-xs">
                {query.trim() ? "Try another name or topic." : "Create one from the sidebar."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul
            aria-label="Channels"
            className="flex flex-col p-2"
            onKeyDown={onListKeyDown}
            ref={listRef}
          >
            {shown.map((channel) => (
              <BrowseRow board={board} channel={channel} key={channel.path} onOpen={openChannel} />
            ))}
          </ul>
        )}
        {data?.more ? (
          <p className="px-6 pb-4 text-muted-foreground text-xs">
            Showing the first {data.channels.length.toLocaleString("en-US")} channels. Search to
            find the rest by name.
          </p>
        ) : null}
      </ScrollArea>
    </div>
  );
}

function BrowseRow({
  board,
  channel,
  onOpen,
}: {
  board: string;
  channel: BrowseChannel;
  onOpen: (path: string) => void;
}) {
  const join = useJoinChannel();
  const everyone = channel.kind === "everyone";
  const members = everyone ? "Everyone" : countText(channel.memberCount, "member");
  const canJoin = !everyone && !channel.isMember;
  return (
    <li className="group/browse relative flex items-center gap-3 rounded-lg px-3 py-2 has-[[data-browse-row]:focus-visible]:bg-accent/60 hover:bg-accent/40">
      <button
        aria-label={`Open #${channel.path}`}
        className="absolute inset-0 rounded-lg outline-none"
        data-browse-row=""
        onClick={() => onOpen(channel.path)}
        type="button"
      />
      <ChannelIcon
        className="pointer-events-none text-muted-foreground"
        openTo={channel.openTo}
        visibility={channel.visibility}
      />
      <div className="pointer-events-none flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-sm">{channel.path}</span>
        <span className="truncate text-muted-foreground text-xs">
          {members}
          {channel.isMember && !everyone ? " · You're a member" : null}
          {channel.topic ? ` · ${channel.topic}` : null}
        </span>
      </div>
      {canJoin ? (
        <Button
          className="relative"
          disabled={join.isPending}
          onClick={() => join.mutate({ board, path: channel.path })}
          size="xs"
          variant="outline"
        >
          Join
        </Button>
      ) : (
        <Button
          className={cn(
            "relative opacity-0 group-hover/browse:opacity-100 focus-visible:opacity-100",
          )}
          onClick={() => onOpen(channel.path)}
          size="xs"
          tabIndex={-1}
          variant="ghost"
        >
          Open
        </Button>
      )}
    </li>
  );
}
