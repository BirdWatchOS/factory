// The Members tab: who is in the channel, searchable; Add people and Remove for those allowed.
// An everyone channel says so, and a board owner can limit it to members from here.
// After t3code@cba2f06 apps/web/src/components/settings/AuthorizedClientsSettings.tsx (a
// list of rows with a toolbar) and apps/web/src/components/settings/itemRows.ts (row layout).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input-group";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { TZDate } from "@date-fns/tz";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { InfoIcon, SearchIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { IdentityBadge } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { q, useMe } from "~/data/queries";
import { SettingsEmpty, SettingsSection } from "~/features/settings/settings-section";
import { useTimeZone } from "~/lib/time";

import {
  addMembersToast,
  countText,
  handleOf,
  memberOptions,
  searchMembers,
  visibilityText,
} from "./channel-model";
import type { Info } from "./channel-optimistic";
import { LeaveChannelButton } from "./leave-channel";
import { MemberPicker } from "./member-picker";
import { useAddChannelMembers, useRemoveChannelMember, useUpdateChannel } from "./mutations";
import { NoChannelAccess } from "./no-channel-access";
import { type ChannelMember, channelQueries } from "./queries";
import { useNameOf } from "./use-name-of";

export function ChannelMembersTab({ board, path }: { board: string; path: string }) {
  const { data: info } = useSuspenseQuery(q.channelInfo(board, path));
  const { data: list } = useSuspenseQuery(channelQueries.members(board, path));
  const me = useMe();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  if (!info || !list) return <NoChannelAccess />;
  const everyone = info.membership.kind === "everyone";
  const shown = searchMembers(list.members, query, me.principal);

  return (
    <>
      {everyone ? <EveryoneNotice board={board} info={info} /> : null}
      <SettingsSection
        description={
          <>
            {everyone
              ? `${countText(info.membership.memberCount, "person", "people")} can read and post here.`
              : `${countText(info.membership.memberCount, "member")}${
                  info.membership.visibility === "private" ? " · Private channel" : ""
                }`}
            {!everyone && info.membership.visibility === "public" ? (
              <span className="block text-muted-foreground text-xs">
                {visibilityText(info.membership)}
              </span>
            ) : null}
          </>
        }
        headerAction={
          !everyone && info.rights.addMembers && !adding ? (
            <Button onClick={() => setAdding(true)} size="xs" variant="outline">
              <UserPlusIcon aria-hidden />
              Add people
            </Button>
          ) : null
        }
        title="Members"
      >
        {!everyone && adding ? (
          <AddPeople
            board={board}
            members={list.members}
            onDone={() => setAdding(false)}
            path={path}
          />
        ) : null}
        <div className="px-3 py-2.5 sm:px-4">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search members"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search members"
              type="search"
              value={query}
            />
          </InputGroup>
        </div>
        {shown.length === 0 ? (
          <SettingsEmpty
            description={query.trim() ? "Try another name or handle." : undefined}
            icon={UsersIcon}
            title={query.trim() ? "No one matches." : "No members yet."}
          />
        ) : (
          <ul aria-label={`Members of #${path}`} className="divide-y divide-border/50">
            {shown.map((member) => (
              <MemberRow
                board={board}
                info={info}
                key={member.principal}
                member={member}
                path={path}
              />
            ))}
          </ul>
        )}
        {list.more ? (
          <p className="px-3 py-2.5 text-muted-foreground text-xs sm:px-4">
            Showing the first {list.members.length.toLocaleString("en-US")} members.
          </p>
        ) : null}
      </SettingsSection>
    </>
  );
}

/** An everyone channel: who is in it, and "Limit to members" for board owners. */
export function EveryoneNotice({ board, info }: { board: string; info: Info }) {
  const [confirming, setConfirming] = useState(false);
  // Optimistic: the channel turns members-only at once, which unmounts this notice, so the
  // confirm closes right away and a refusal shows as a toast.
  const update = useUpdateChannel();
  const people = countText(info.membership.memberCount, "person", "people");
  return (
    <>
      <Alert variant="info">
        <InfoIcon />
        <AlertDescription>
          Everyone on the board is in #{info.path}, including people who join later.
        </AlertDescription>
        {info.rights.limitToMembers ? (
          <AlertAction>
            <Button onClick={() => setConfirming(true)} size="xs" variant="outline">
              Limit to members
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
      <ConfirmDialog
        confirmLabel="Limit to members"
        description={
          <>
            Everyone on the board now ({people}) becomes a member of #{info.path}. People who join
            the board later are not added: a member adds them. After this, members can leave, and
            the channel can be made private.
          </>
        }
        destructive={false}
        onConfirm={() => {
          update.mutate({ board, path: info.path, limitToMembers: true });
        }}
        onOpenChange={setConfirming}
        open={confirming}
        title={`Limit #${info.path} to members?`}
      />
    </>
  );
}

function AddPeople({
  board,
  path,
  members,
  onDone,
}: {
  board: string;
  path: string;
  members: readonly ChannelMember[];
  onDone: () => void;
}) {
  const me = useMe();
  const nameOf = useNameOf();
  const { data: mentionables } = useQuery(q.mentionables(board));
  const [chosen, setChosen] = useState<string[]>([]);
  // The toast is a hook-level callback: this form closes at once, before the server answers.
  const add = useAddChannelMembers({
    onSuccess: (result, args) => {
      const toast = addMembersToast(result, args.path, nameOf);
      toastManager.add(
        toast.description
          ? { type: toast.type, title: toast.title, description: toast.description }
          : { type: toast.type, title: toast.title },
      );
    },
  });
  const options = memberOptions(
    mentionables ?? [],
    new Set([me.principal, ...members.map((m) => m.principal)]),
  );
  const submit = () => {
    if (chosen.length === 0) return;
    add.mutate({ board, path, members: chosen });
    onDone();
  };
  return (
    <div className="flex flex-col gap-2 px-3 py-3 sm:px-4">
      <span className="font-medium text-sm" id={`add-people-${path}`}>
        Add people to #{path}
      </span>
      <MemberPicker
        aria-labelledby={`add-people-${path}`}
        label="Choose people"
        onChange={setChosen}
        options={options}
        value={chosen}
      />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone} size="sm" variant="outline">
          Cancel
        </Button>
        <Button disabled={chosen.length === 0} onClick={submit} size="sm">
          {chosen.length > 0 ? `Add (${chosen.length})` : "Add"}
        </Button>
      </div>
    </div>
  );
}

function MemberRow({
  board,
  path,
  info,
  member,
}: {
  board: string;
  path: string;
  info: Info;
  member: ChannelMember;
}) {
  const me = useMe();
  const zone = useTimeZone();
  const [confirming, setConfirming] = useState(false);
  // Optimistic: the row goes at once (with its confirm), so a refusal shows as a toast.
  const remove = useRemoveChannelMember();
  const isMe = member.principal === me.principal;
  const canRemove = !isMe && info.rights.removeMembers && info.membership.kind === "members";
  const added =
    member.addedBy && member.addedAt
      ? `added by ${member.addedBy === me.principal ? "you" : handleOf(member.addedBy)}, ${format(new TZDate(member.addedAt, zone), "MMM d")}`
      : null;
  return (
    <li
      className={cn(
        "flex min-h-14 items-center gap-3 px-3 py-2 sm:px-4",
        member.disabled && "opacity-64",
      )}
    >
      <Avatar actor={member.principal} kind={member.kind} size="md" />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate font-medium text-sm">{member.name}</span>
          {isMe ? <IdentityBadge>You</IdentityBadge> : null}
          {member.role === "owner" ? <IdentityBadge>Owner</IdentityBadge> : null}
          {member.creator ? <IdentityBadge>Creator</IdentityBadge> : null}
          {member.kind === "service" ? <IdentityBadge>Service</IdentityBadge> : null}
          {member.disabled ? (
            <Badge size="sm" variant="outline">
              {member.kind === "service" ? "No live key" : "Disabled"}
            </Badge>
          ) : null}
          {member.noAccess && !member.disabled ? (
            <SharedTooltipTrigger
              label="Its key's grants don't let it read this channel, so being a member does nothing yet."
              render={<span className="inline-flex" tabIndex={0} />}
            >
              <Badge size="sm" variant="warning">
                No access
              </Badge>
            </SharedTooltipTrigger>
          ) : null}
        </div>
        <span className="truncate text-muted-foreground text-xs">
          @{member.handle}
          {added ? ` · ${added}` : null}
        </span>
      </div>
      {isMe && info.membership.kind === "members" && info.rights.leave ? (
        <LeaveChannelButton board={board} info={info} size="xs" />
      ) : null}
      {canRemove ? (
        <>
          <Button
            aria-label={`Remove ${member.name} from #${path}`}
            disabled={remove.isPending}
            onClick={() => setConfirming(true)}
            size="xs"
            variant="ghost"
          >
            {remove.isPending ? <Spinner className="size-3.5" /> : null}
            Remove
          </Button>
          <ConfirmDialog
            confirmLabel="Remove"
            description={
              info.membership.visibility === "private"
                ? `${member.name} loses access to #${path} and every channel under it.`
                : `#${path} leaves ${member.name}'s sidebar. They can still find it and join again.`
            }
            onConfirm={() => {
              remove.mutate({ board, path, member: member.principal });
            }}
            onOpenChange={setConfirming}
            open={confirming}
            title={`Remove ${member.name} from #${path}?`}
          />
        </>
      ) : null}
    </li>
  );
}
