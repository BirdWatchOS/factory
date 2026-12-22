"use client";
// A channel's topic-card timeline: posted order, oldest at the top. Discussions open in the panel.
// The primary action and search share the top bar; channel facts and members sit above the timeline.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (header and readable content lane).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { usePrefetchQuery, useSuspenseQuery } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { NotFound } from "~/components/not-found";
import { Page } from "~/components/page";
import { type ChannelInfo, q } from "~/data/queries";
import { ChannelHeaderActions, useChannelCrumbs } from "~/features/chat/channel-header";
import { ChannelBar, ChannelPrimaryAction } from "~/features/chat/timeline/channel-bar";
import { ChannelTimeline } from "~/features/chat/timeline/channel-timeline";
import { Link, useBoardParams } from "~/lib/router";
import { useShell } from "~/shell/shell-context";

/** "eng/backend/" from the address becomes the channel path "eng/backend". */
function channelOf(splat: string | undefined): string {
  return (splat ?? "").replace(/^\/+|\/+$/g, "");
}

export function ChannelPage() {
  const { board = "", _splat } = useBoardParams();
  const channel = channelOf(_splat);
  // The timeline loads beside the channel's facts, not after.
  usePrefetchQuery(q.timeline(board, channel));
  const { data: info } = useSuspenseQuery(q.channelInfo(board, channel));
  // A fresh view per channel: unread dots, opened rows and read marks start over.
  return <ChannelView board={board} channel={channel} info={info} key={`${board}/${channel}`} />;
}

function ChannelView({
  board,
  channel,
  info,
}: {
  board: string;
  channel: string;
  info: ChannelInfo;
}) {
  const crumbs = useChannelCrumbs(board, channel);
  const [creating, setCreating] = useState(false);
  // The button that opened the New thread dialog, so closing it returns focus there.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const shell = useShell();
  // Whether this view has shown the channel. When it then turns null (you were removed, or it
  // was made private without you), say so instead of claiming it does not exist. Adjusted while
  // rendering, so no frame shows the wrong message.
  const [wasFound, setWasFound] = useState(info !== null);
  if (info !== null && !wasFound) setWasFound(true);

  const toBoard = (
    <Button
      render={<Link params={{ board }} replace to="/board/$board" />}
      variant={wasFound ? "default" : "outline"}
    >
      Go to the board
    </Button>
  );

  if (!info && wasFound) {
    return (
      <Page crumbs={crumbs}>
        <NotFound
          action={toBoard}
          description="Someone removed you from it, or made it private. Ask a member to add you back."
          title={`You no longer have access to # ${channel}`}
        />
      </Page>
    );
  }
  if (!info) {
    return (
      <Page crumbs={crumbs}>
        <NotFound
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => shell.openCreateChannel("", channel)}>
                <PlusIcon aria-hidden="true" />
                Create # {channel}
              </Button>
              {toBoard}
            </div>
          }
          description={`There is no # ${channel} on ${board}, or you can't read it. It may have been renamed.`}
          title="Channel not found"
        />
      </Page>
    );
  }
  return (
    <Page
      actions={
        <>
          <ChannelPrimaryAction
            returnFocusRef={returnFocusRef}
            board={board}
            channel={channel}
            info={info}
            creating={creating}
            setCreating={setCreating}
          />
          <ChannelHeaderActions board={board} channel={channel} />
        </>
      }
      crumbs={crumbs}
      scroll={false}
      bodyClassName="@container"
    >
      <ChannelBar
        returnFocusRef={returnFocusRef}
        board={board}
        channel={channel}
        info={info}
        creating={creating}
        setCreating={setCreating}
      />
      <ChannelTimeline
        board={board}
        channel={channel}
        info={info}
        creating={creating}
        setCreating={setCreating}
        returnFocusRef={returnFocusRef}
      />
    </Page>
  );
}
