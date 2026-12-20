// The Details panel for a channel, in the right panel: its topic and description, who made it,
// who is in it and who can see it, the first members, its newest files (See all files opens the
// Files list), and a way into the channel settings.
// Its close button shows inline too, just before the window's fixed panel toggles.
// After t3code@cba2f06 apps/web/src/components/chat/ThreadDetailsSection.tsx (the sections) and
// apps/web/src/components/chat/ChatRightPanel.tsx (the panel header).
import { PanelHeader } from "~/shell/panel-header";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { ThreadDetailsSection } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ThreadDetailsSection";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { PencilIcon, Settings2Icon, UserPlusIcon, XIcon } from "lucide-react";
import { useId } from "react";

import { ActorName } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { ErrorLine } from "~/components/error-state";
import { q, useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { FileRowItem } from "~/features/files/file-row";
import { openViewer } from "~/features/files/media-viewer-store";
import { channelFilesQuery, galleryIndexes, galleryOf } from "~/features/files/queries";
import { useTimeZone } from "~/lib/time";
import { type ChannelDetailsPanelProps, useShell } from "~/shell/shell-context";
import { SHORTCUTS, shortcutText, useIsMac } from "~/shell/shortcuts";

import { openChannelSettings } from "./channel-dialogs-store";
import { ChannelIcon } from "./channel-icon";
import { countText, formatDate, membersText, sortMembers, visibilityText } from "./channel-model";
import { NO_ACCESS_TEXT } from "./no-channel-access";
import { channelQueries } from "./queries";
import { useNameOf } from "./use-name-of";

const PREVIEW = 8;

export function ChannelDetailsPanel({ board, path, onClose }: ChannelDetailsPanelProps) {
  const id = useId();
  const mac = useIsMac();
  const { data: info } = useSuspenseQuery(q.channelInfo(board, path));
  const zone = useTimeZone();
  const nameOf = useNameOf();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader>
        <h2 className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-sm">
          <ChannelIcon
            className="text-muted-foreground"
            kind={info?.membership.kind}
            openTo={info?.membership.openTo}
            visibility={info?.membership.visibility}
          />
          <span className="min-w-0 truncate">{path}</span>
        </h2>
        {info ? (
          <SharedTooltipTrigger
            label="Channel settings"
            render={
              <Button
                aria-label="Channel settings"
                onClick={() => openChannelSettings(path, "about")}
                size="icon-sm"
                variant="ghost-muted"
              />
            }
          >
            <Settings2Icon className="size-4" />
          </SharedTooltipTrigger>
        ) : null}
        <SharedTooltipTrigger
          label={
            <span className="flex items-center gap-2">
              Close panel <Kbd>{shortcutText(SHORTCUTS.escape.keys, mac)}</Kbd>
            </span>
          }
          render={
            <Button
              aria-label="Close panel"
              onClick={onClose}
              size="icon-sm"
              variant="ghost-muted"
            />
          }
        >
          <XIcon aria-hidden className="size-4" />
        </SharedTooltipTrigger>
      </PanelHeader>
      <div className="header-scroll-fade min-h-0 flex-1 overflow-y-auto">
        {info ? (
          <>
            <ThreadDetailsSection
              actions={
                info.rights.edit ? (
                  <Button
                    aria-label="Edit topic and description"
                    onClick={() => openChannelSettings(path, "about")}
                    size="icon-xs"
                    variant="ghost-muted"
                  >
                    <PencilIcon />
                  </Button>
                ) : null
              }
              headingId={`${id}-about`}
              separated={false}
              title="About"
            >
              <div className="flex flex-col gap-2 px-2.5 text-sm">
                {info.topic ? <p className="text-pretty">{info.topic}</p> : null}
                {info.description ? (
                  <p className="line-clamp-6 whitespace-pre-wrap text-pretty text-muted-foreground">
                    {info.description}
                  </p>
                ) : null}
                {!info.topic && !info.description ? (
                  <p className="text-muted-foreground">No topic or description yet.</p>
                ) : null}
                <p className="text-muted-foreground text-xs">
                  Created by{" "}
                  <ActorName
                    actor={info.createdBy}
                    className="font-normal text-muted-foreground text-xs"
                    name={nameOf(info.createdBy)}
                  />{" "}
                  on {formatDate(info.createdAt, zone)}
                </p>
                {info.subChannels > 0 ? (
                  <p className="text-muted-foreground text-xs">
                    {countText(info.subChannels, "sub-channel")}
                  </p>
                ) : null}
              </div>
            </ThreadDetailsSection>
            <ThreadDetailsSection headingId={`${id}-access`} title="Who can see it">
              <div className="flex flex-col gap-1 px-2.5 text-sm">
                <p>{membersText(info.membership)}</p>
                <p className="text-muted-foreground text-xs">{visibilityText(info.membership)}</p>
              </div>
            </ThreadDetailsSection>
            <ThreadDetailsSection
              actions={
                info.rights.addMembers ? (
                  <SharedTooltipTrigger
                    label="Add people"
                    render={
                      <Button
                        aria-label="Add people"
                        onClick={() => openChannelSettings(path, "members")}
                        size="icon-xs"
                        variant="ghost-muted"
                      />
                    }
                  >
                    <UserPlusIcon />
                  </SharedTooltipTrigger>
                ) : null
              }
              headingId={`${id}-members`}
              title={`Members · ${info.membership.memberCount.toLocaleString("en-US")}`}
            >
              <MembersPreview board={board} path={path} />
            </ThreadDetailsSection>
            <ThreadDetailsSection headingId={`${id}-files`} title="Files">
              <FilesPreview board={board} path={path} />
            </ThreadDetailsSection>
            <div className="px-4.5 pt-1 pb-4">
              <Button
                onClick={() => openChannelSettings(path, "about")}
                size="sm"
                variant="outline"
              >
                <Settings2Icon aria-hidden />
                Open settings
              </Button>
            </div>
          </>
        ) : (
          <p className="p-4 text-muted-foreground text-sm" role="status">
            {NO_ACCESS_TEXT}
          </p>
        )}
      </div>
    </div>
  );
}

function MembersPreview({ board, path }: { board: string; path: string }) {
  const me = useMe();
  const { data: list, isPending } = useQuery(channelQueries.members(board, path));
  if (isPending) {
    return (
      <div aria-busy="true" className="flex flex-col gap-1 px-2.5" role="status">
        <span className="sr-only">Loading members</span>
        {["a", "b", "c"].map((key) => (
          <div className="flex h-8 items-center gap-2" key={key}>
            <Skeleton className="size-5" />
            <Skeleton className="h-3.5 w-32" />
          </div>
        ))}
      </div>
    );
  }
  if (!list) return null;
  const first = sortMembers(list.members, me.principal).slice(0, PREVIEW);
  return (
    <div className="flex flex-col">
      <ul aria-label="Members">
        {first.map((member) => (
          <li className="flex h-8 min-w-0 items-center gap-2 px-2.5 text-sm" key={member.principal}>
            <Avatar actor={member.principal} kind={member.kind} size="xs" />
            <span className="min-w-0 truncate">{member.name}</span>
            {member.principal === me.principal ? (
              <span className="shrink-0 text-muted-foreground text-xs">you</span>
            ) : null}
          </li>
        ))}
      </ul>
      <Button
        className="mt-1 justify-start"
        onClick={() => openChannelSettings(path, "members")}
        size="sm"
        variant="ghost"
      >
        See all members
      </Button>
    </div>
  );
}

/** The channel's 5 newest files, then See all files (the Files list in this panel). */
function FilesPreview({ board, path }: { board: string; path: string }) {
  const shell = useShell();
  const names = useActorNames();
  const { data, isPending, isError, refetch } = useQuery(channelFilesQuery(board, path));
  if (isPending) {
    return (
      <div aria-busy="true" className="flex flex-col gap-1 px-2.5" role="status">
        <span className="sr-only">Loading files</span>
        {["a", "b"].map((key) => (
          <div className="flex h-10 items-center gap-2" key={key}>
            <Skeleton className="size-8" />
            <Skeleton className="h-3.5 w-32" />
          </div>
        ))}
      </div>
    );
  }
  const rows = data?.files ?? [];
  const gallery = galleryOf(rows);
  const indexes = galleryIndexes(rows);
  // A failed load says so; after a failed reload, the rows shown may be out of date.
  return (
    <div className="flex flex-col">
      {isError ? (
        <ErrorLine
          className="px-2.5"
          onRetry={() => void refetch()}
          title={rows.length === 0 ? "Couldn't load files." : "Couldn't refresh files."}
        />
      ) : null}
      {rows.length === 0 ? (
        isError ? null : (
          <p className="px-2.5 text-muted-foreground text-sm">No files yet.</p>
        )
      ) : (
        <ul aria-label="Newest files" className="flex flex-col">
          {rows.map((row, at) => {
            const index = indexes[at] ?? -1;
            return (
              <FileRowItem
                image={index >= 0}
                key={`${row.file.id}:${row.message.id}`}
                names={names}
                onOpenImage={(opener) => openViewer(gallery, index, opener)}
                row={row}
              />
            );
          })}
        </ul>
      )}
      <Button
        className="mt-1 justify-start"
        onClick={() => shell.openFiles({ channel: path })}
        size="sm"
        variant="ghost"
      >
        See all files
      </Button>
    </div>
  );
}

export default ChannelDetailsPanel;
