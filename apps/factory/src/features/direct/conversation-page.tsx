"use client";
// One direct message conversation (D152) at /board/<b>/dm/<key>: a header with its people (the
// member list, with "Add people…", which starts a new conversation) and its Files, and the
// thread panel's chat in direct mode as the page (features/chat/thread/thread-view.tsx). The
// board in the address is only the one you are on; the conversation is the same on every board.
// At phone width it fills the screen, with a back arrow to All direct messages.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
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
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftIcon, FilesIcon, MessageSquareOffIcon, UserPlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Avatar } from "~/components/avatar";
import { appOrigin } from "~/components/message-text";
import { ErrorState } from "~/components/error-state";
import { Page } from "~/components/page";
import { RowSkeleton } from "~/components/row-skeleton";
import { boardQuery } from "~/data/board-query";
import { type Me, useMe } from "~/data/queries";
import { ThreadView } from "~/features/chat/thread/thread-view";
import { useActorNames } from "~/features/chat/queries";
import { FileRowItem } from "~/features/files/file-row";
import { api } from "~/lib/api";
import { errorCode } from "~/lib/board";
import { Link, useNavigate, useBoardParams, useSearch } from "~/lib/router";

import { ConversationAvatar } from "./direct-sidebar-section";
import {
  blockedText,
  composerPlaceholder,
  conversationName,
  type DirectConversation,
  memberName,
  othersOf,
} from "./direct-model";
import { useSendTyping, useStartDirect } from "./mutations";
import {
  DIRECT_LIST_ROUTE,
  DIRECT_MESSAGE_PARAM,
  DIRECT_ROUTE,
  directMessageAddress,
  NEW_DIRECT_ROUTE,
} from "./paths";
import { directQueries } from "./queries";
import { typingText } from "./typing-model";
import { useDirectLive } from "./use-direct-live";

function validateSearch(search: Record<string, unknown>): { m?: string } {
  const m = search[DIRECT_MESSAGE_PARAM];
  const text = typeof m === "number" ? String(m) : typeof m === "string" ? m : "";
  return /^\d{1,15}$/.test(text) ? { m: text } : {};
}

export function ConversationPage() {
  const params = useBoardParams();
  const board = params.board ?? "";
  const key = params.key ?? "";
  const me = useMe();
  const info = useQuery(directQueries.info(key));
  const conversation = info.data;
  const crumbs = [
    {
      key: "direct",
      label: "Direct messages",
      link: <Link params={{ board }} to={DIRECT_LIST_ROUTE} />,
    },
    {
      key: "conversation",
      label: conversation ? conversationName(conversation, me.principal) : "Conversation",
    },
  ];
  const back = (
    <SharedTooltipTrigger
      label="All direct messages"
      render={
        <Button
          aria-label="All direct messages"
          // The phone's way back; on a wide screen the sidebar and the crumbs do it.
          className="sm:hidden"
          render={<Link params={{ board }} to={DIRECT_LIST_ROUTE} />}
          size="icon-sm"
          variant="ghost"
        />
      }
    >
      <ArrowLeftIcon aria-hidden />
    </SharedTooltipTrigger>
  );

  if (info.isError && !conversation) {
    const missing = errorCode(info.error) === "board_not_found";
    return (
      <Page actions={back} crumbs={crumbs} scroll={false}>
        {missing ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquareOffIcon />
              </EmptyMedia>
              <EmptyTitle>Conversation not found</EmptyTitle>
              <EmptyDescription>It may have been removed, or you are not in it.</EmptyDescription>
            </EmptyHeader>
            <Button render={<Link params={{ board }} to={DIRECT_LIST_ROUTE} />} variant="outline">
              All direct messages
            </Button>
          </Empty>
        ) : (
          <ErrorState
            className="py-8"
            error={info.error}
            onRetry={() => void info.refetch()}
            title="Couldn't load this conversation"
          />
        )}
      </Page>
    );
  }
  if (!conversation) {
    return (
      <Page actions={back} crumbs={crumbs} scroll={false}>
        <RowSkeleton className="px-4 py-3" count={4} label="Loading messages" variant="message" />
      </Page>
    );
  }
  return (
    <Page
      actions={
        <>
          <MembersMenu board={board} conversation={conversation} me={me} />
          <FilesButton conversation={conversation} />
          {back}
        </>
      }
      crumbs={crumbs}
      scroll={false}
    >
      <Conversation board={board} conversation={conversation} me={me} />
    </Page>
  );
}

export function Conversation({
  board,
  conversation,
  me,
  onSent,
}: {
  board: string;
  conversation: DirectConversation;
  me: Me;
  /** A message left the composer (New message then opens the conversation's page). */
  onSent?: () => void;
}) {
  const navigate = useNavigate();
  const search = useSearch(validateSearch);
  const key = conversation.key;
  const typing = useDirectLive(key, conversation.root, me.actor, true);
  const sendTyping = useSendTyping(key);
  useReopen(conversation, me.principal);
  const names = conversation.members
    .filter((member) => typing.includes(member.principal))
    .map((member) => member.name);
  const status = typingText(names);
  return (
    <ThreadView
      board={key}
      direct={{
        label: conversationName(conversation, me.principal),
        placeholder: composerPlaceholder(conversation, me.principal),
        blocked: blockedText(conversation, me.principal),
        intro: <ConversationIntro conversation={conversation} me={me.principal} />,
        status: (
          <p aria-live="polite" className="h-5 truncate px-1 text-muted-foreground text-xs">
            {status}
          </p>
        ),
        linkTo: (message) => directMessageAddress(appOrigin(), board, key, message.id),
        highlightParam: DIRECT_MESSAGE_PARAM,
        onType: sendTyping,
        ...(onSent ? { onSent } : {}),
        mentions: {
          members: conversation.members.map((member) => member.principal),
          label: "this conversation",
          peopleOnly: true,
        },
      }}
      id={conversation.root}
      {...(search.m !== undefined ? { highlight: search.m } : {})}
      onClose={() => void navigate({ to: DIRECT_LIST_ROUTE, params: { board } })}
    />
  );
}

/**
 * Opening a conversation you closed puts it back in your sidebar, as in Slack: direct.start finds
 * it and clears your Close. Once per conversation while this page shows it.
 */
function useReopen(conversation: DirectConversation, me: string) {
  const { mutate } = useStartDirect();
  const done = useRef<string | null>(null);
  const { key, closed } = conversation;
  const people = othersOf(conversation, me)
    .map((member) => member.handle)
    .join(",");
  useEffect(() => {
    if (!closed || done.current === key) return;
    done.current = key;
    mutate({ people: people === "" ? [] : people.split(",") });
  }, [closed, key, people, mutate]);
}

/** The start of a conversation: who is in it. */
function ConversationIntro({ conversation, me }: { conversation: DirectConversation; me: string }) {
  const others = othersOf(conversation, me);
  return (
    <div className="flex flex-col items-start gap-2 pt-6 pb-4">
      <ConversationAvatar conversation={conversation} me={me} size="md" />
      <p className="font-semibold text-base text-foreground">
        {conversationName(conversation, me)}
      </p>
      <p className="text-muted-foreground text-sm">
        {others.length === 0
          ? "This is your space. Draft messages, list your to-dos, or keep links and files handy."
          : `This is the start of your direct messages with ${others
              .map((member) => member.name)
              .join(", ")}. Only the people here can see them.`}
      </p>
    </div>
  );
}

/** The people in the conversation, and "Add people…", which starts a new conversation. */
function MembersMenu({
  board,
  conversation,
  me,
}: {
  board: string;
  conversation: DirectConversation;
  me: Me;
}) {
  const navigate = useNavigate();
  const others = othersOf(conversation, me.principal);
  const handles = others.map((member) => member.handle);
  return (
    <Menu>
      <SharedTooltipTrigger
        label="People in this conversation"
        render={
          <MenuTrigger
            render={
              <Button
                aria-label={`People in this conversation: ${conversation.members.length}`}
                size="sm"
                variant="ghost"
              />
            }
          />
        }
      >
        <ConversationAvatar conversation={conversation} me={me.principal} />
        <span className="tabular-nums">{conversation.members.length}</span>
      </SharedTooltipTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>People</MenuGroupLabel>
          {conversation.members.map((member) => (
            <MenuItem
              key={member.principal}
              onClick={() => {
                if (member.principal === me.principal || member.disabled) return;
                void navigate({
                  to: NEW_DIRECT_ROUTE,
                  params: { board },
                  search: { to: member.handle },
                });
              }}
            >
              <Avatar actor={member.principal} kind="person" size="xs" />
              <span className={member.disabled ? "text-muted-foreground" : undefined}>
                {memberName(member)}
                {member.principal === me.principal ? " (you)" : ""}
              </span>
            </MenuItem>
          ))}
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          onClick={() =>
            void navigate({
              to: NEW_DIRECT_ROUTE,
              params: { board },
              search: { to: handles.join(",") || undefined },
            })
          }
        >
          <UserPlusIcon aria-hidden />
          Add people…
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** The conversation's files, which never leave it. */
function FilesButton({ conversation }: { conversation: DirectConversation }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SharedTooltipTrigger
        label="Files"
        render={
          <Button
            aria-label="Files in this conversation"
            onClick={() => setOpen(true)}
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <FilesIcon aria-hidden />
      </SharedTooltipTrigger>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>Files</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {open ? <ConversationFiles conversation={conversation} /> : null}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function ConversationFiles({ conversation }: { conversation: DirectConversation }) {
  const params = useBoardParams();
  const board = params.board ?? "";
  const navigate = useNavigate();
  const names = useActorNames();
  const files = useQuery(boardQuery(api.files.listFiles, { board: conversation.key, limit: 100 }));
  if (files.isError && !files.data) {
    return (
      <ErrorState
        className="py-6"
        error={files.error}
        onRetry={() => void files.refetch()}
        title="Couldn't load files"
      />
    );
  }
  if (!files.data) return <RowSkeleton count={3} label="Loading files" />;
  if (files.data.files.length === 0) {
    return <p className="py-4 text-muted-foreground text-sm">No files in this conversation yet.</p>;
  }
  return (
    <ul className="flex flex-col gap-0.5">
      {files.data.files.map((row) => (
        <FileRowItem
          download
          image={false}
          itemKey={row.file.id}
          key={row.file.id}
          names={names}
          onOpenInThread={() =>
            void navigate({
              to: DIRECT_ROUTE,
              params: { board, key: conversation.key },
              search: { [DIRECT_MESSAGE_PARAM]: Number(row.message.id) },
            })
          }
          row={row}
        />
      ))}
    </ul>
  );
}
