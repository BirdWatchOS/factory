// The Settings tab: who can see the channel (Public or Private, with the warnings), and your
// own membership (Join or Leave). An everyone channel explains that a board owner can limit it
// to members first.
// After t3code@cba2f06 apps/web/src/components/settings/settingsLayout.tsx (rows) and
// apps/web/src/components/settings/LinkAccessPicker.tsx (two choices as cards).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Radio,
  RadioGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/radio-group";
import { useSuspenseQuery } from "@tanstack/react-query";
import { HashIcon, LockIcon } from "lucide-react";
import { useId, useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { q } from "~/data/queries";
import { SettingsRow } from "~/features/settings/settings-row";
import { SettingsSection } from "~/features/settings/settings-section";

import { type ChannelVisibility, countText } from "./channel-model";
import { EveryoneNotice } from "./channel-members-tab";
import type { Info } from "./channel-optimistic";
import { LAST_MEMBER_TEXT, LeaveChannelButton } from "./leave-channel";
import { useJoinChannel, useUpdateChannel } from "./mutations";
import { NoChannelAccess } from "./no-channel-access";

const CHOICES: readonly {
  value: ChannelVisibility;
  label: string;
  description: string;
  icon: typeof HashIcon;
}[] = [
  {
    value: "public",
    label: "Public",
    description: "Anyone on the board can find it, read it and join.",
    icon: HashIcon,
  },
  {
    value: "private",
    label: "Private",
    description: "Only members can see it, board owners included.",
    icon: LockIcon,
  },
];

export function ChannelSettingsTabBody({ board, path }: { board: string; path: string }) {
  const { data: info } = useSuspenseQuery(q.channelInfo(board, path));
  if (!info) return <NoChannelAccess />;
  return (
    <>
      <SettingsSection title="Who can see it">
        {info.membership.kind === "everyone" ? (
          <div className="flex flex-col gap-3 p-3 sm:p-4">
            <p className="text-muted-foreground text-sm">
              #{path} is public, and everyone on the board is in it. To make it private, a board
              owner limits it to members first.
            </p>
            <EveryoneNotice board={board} info={info} />
          </div>
        ) : (
          <VisibilityRow board={board} info={info} />
        )}
      </SettingsSection>
      <SettingsSection title="Your membership">
        <MembershipRow board={board} info={info} />
      </SettingsSection>
    </>
  );
}

function VisibilityRow({ board, info }: { board: string; info: Info }) {
  const id = useId();
  const [wanted, setWanted] = useState<ChannelVisibility | null>(null);
  const update = useUpdateChannel({ errorToast: false });
  const current = info.membership.visibility;
  const canChange = info.rights.changeVisibility;
  const path = info.path;
  const members = countText(info.membership.memberCount, "member");
  const subs = countText(info.subChannels, "sub-channel");
  const why = canChange
    ? null
    : current === "public" && info.subChannels > 0 && info.rights.removeMembers
      ? "It has sub-channels, so only a board owner can make it private."
      : current === "public" && !info.membership.isMember && info.rights.removeMembers
        ? "Join it before you make it private."
        : "Only the channel's creator or a board owner can change this.";

  return (
    <SettingsRow
      description="Private hides the channel and its history from everyone who isn't a member."
      status={why}
      title="Visibility"
    >
      <RadioGroup
        aria-describedby={why ? `${id}-why` : undefined}
        aria-label="Visibility"
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        disabled={!canChange || update.isPending}
        onValueChange={(next) => {
          if ((next === "public" || next === "private") && next !== current) setWanted(next);
        }}
        value={current}
      >
        {CHOICES.map((choice) => {
          const Icon = choice.icon;
          return (
            <label
              className={cn(
                "flex items-start gap-3 rounded-lg border border-border/70 p-3 transition-colors has-data-checked:border-primary/40 has-data-checked:bg-primary/4",
                canChange
                  ? "cursor-pointer hover:bg-accent/30"
                  : "cursor-default has-data-disabled:opacity-80",
              )}
              key={choice.value}
            >
              <Radio className="mt-0.5" value={choice.value} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex items-center gap-1.5 font-medium text-sm">
                  <Icon aria-hidden className="size-3.5 text-muted-foreground" />
                  {choice.label}
                </span>
                <span className="text-muted-foreground text-xs">{choice.description}</span>
              </span>
            </label>
          );
        })}
      </RadioGroup>
      {why ? (
        <span className="sr-only" id={`${id}-why`}>
          {why}
        </span>
      ) : null}
      <ConfirmDialog
        confirmLabel={wanted === "private" ? "Make private" : "Make public"}
        description={
          wanted === "private"
            ? `Only its ${members} will see #${path} and its history. It is hidden from everyone else, board owners included.${
                info.subChannels > 0
                  ? ` Its ${subs} are hidden from everyone who isn't a member of #${path} too.`
                  : ""
              }`
            : `Everyone on the board can find #${path}, read its whole history and join it.`
        }
        destructive={wanted === "private"}
        onConfirm={() =>
          wanted ? update.mutateAsync({ board, path, visibility: wanted }) : undefined
        }
        onOpenChange={(open) => {
          if (!open) setWanted(null);
        }}
        open={wanted !== null}
        title={wanted === "private" ? `Make #${path} private?` : `Make #${path} public?`}
      />
    </SettingsRow>
  );
}

function MembershipRow({ board, info }: { board: string; info: Info }) {
  const join = useJoinChannel();
  const m = info.membership;
  if (m.kind === "everyone") {
    return (
      <SettingsRow
        description="Everyone on the board is in this channel, so nobody can leave it."
        title="Member"
      />
    );
  }
  if (!m.isMember) {
    return (
      <SettingsRow
        control={
          info.rights.join ? (
            <Button
              disabled={join.isPending}
              onClick={() => join.mutate({ board, path: info.path })}
              size="sm"
            >
              Join channel
            </Button>
          ) : null
        }
        description={
          info.rights.join
            ? "Join to post here and keep it in your sidebar."
            : "A member can add you."
        }
        title="You're not a member"
      />
    );
  }
  return (
    <SettingsRow
      control={info.rights.leave ? <LeaveChannelButton board={board} info={info} /> : null}
      description={
        info.rights.leave
          ? m.visibility === "private"
            ? "Leaving a private channel takes away your access until a member adds you back."
            : "Leaving takes it out of your sidebar. You can join again."
          : m.visibility === "private"
            ? LAST_MEMBER_TEXT
            : "You can't leave this channel."
      }
      title="You're a member"
    />
  );
}
