// A channel: its threads' first messages as a Slack-like timeline, newest at the bottom, with the
// composer under them. A row's replies open in the right panel (?thread=n); a linked message
// (?message=n) scrolls into view and flashes.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (header, timeline and composer).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { NotFound } from "~/components/not-found";
import { Page } from "~/components/page";
import { type ChannelInfo, q, throwRouteError } from "~/data/queries";
import { ChannelHeaderActions, useChannelCrumbs } from "~/features/chat/channel-header";
import { ChannelTimeline } from "~/features/chat/timeline/channel-timeline";
import { useShell } from "~/shell/shell-context";

/** "eng/backend/" from the address becomes the channel path "eng/backend". */
function channelOf(splat: string | undefined): string {
  return (splat ?? "").replace(/^\/+|\/+$/g, "");
}

/** How long a channel's facts stay subscribed after the pointer only passed over its link. */
const PRELOAD_GC_MS = 15_000;

export const Route = createFileRoute("/_authed/board/$board/c/$")({
  loader: async ({ context: { queryClient }, params, cause }) => {
    const info = q.channelInfo(params.board, channelOf(params._splat));
    // Hovering a link preloads: warm the channel's facts without waiting, and let them go soon,
    // since channelInfo is a live subscription that re-runs on every post to the channel. The
    // board layout has already loaded the sidebar and you.
    if (cause === "preload") {
      void queryClient.prefetchQuery({ ...info, gcTime: PRELOAD_GC_MS });
      return;
    }
    try {
      await Promise.all([
        queryClient.ensureQueryData(info),
        queryClient.ensureQueryData(q.sidebar(params.board)),
        queryClient.ensureQueryData(q.me()),
      ]);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: ({ params }) => ({
    meta: [{ title: `# ${channelOf(params._splat)} · ${params.board} · Factory` }],
  }),
  component: ChannelPage,
});

function ChannelPage() {
  const { board, _splat } = Route.useParams();
  const channel = channelOf(_splat);
  const { data: info } = useSuspenseQuery(q.channelInfo(board, channel));
  // A fresh view per channel: its scroll position, "New" divider and read marks start over.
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
      actions={<ChannelHeaderActions board={board} channel={channel} />}
      border={false}
      crumbs={crumbs}
      scroll={false}
    >
      <ChannelTimeline board={board} channel={channel} info={info} />
    </Page>
  );
}
