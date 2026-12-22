"use client";
// New message (D152) at /board/<b>/dm/new: a To: picker of people (up to 8 others, never agents
// or services), then the conversation. As soon as To: changes, direct.find looks up the
// conversation these people already have: its history shows below at once and the composer
// sends into it, with what you began writing moved into its box; a send there opens the
// conversation's own page. When there is none, the first message is written in the composer card
// (first-message.tsx), kept as a draft through changes to To:, and its send starts the
// conversation (direct.start) and opens it. Files attached to the first message start the
// conversation at once and go to its own message box, so they belong to its direct board.
// ?to=maya,toan fills To: (Mod+K "Message <name>", the member list's "Add people…").
// At phone width it fills the screen: To: on top, history below, the composer at the bottom.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { NotebookPenIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useFilesEnabled } from "~/features/files/files-settings";
import { useFileDrop } from "~/features/files/drop-target";
import type { Picked } from "~/features/files/intake";
import { uploads } from "~/features/files/upload-store";

import { ErrorState } from "~/components/error-state";
import { Page } from "~/components/page";
import { RowSkeleton } from "~/components/row-skeleton";
import { type Me, q, useMe } from "~/data/queries";
import { draftKeyFor } from "~/features/chat/composer/drafts-store";
import { memberOptions } from "~/features/channels/channel-model";
import { MemberPicker } from "~/features/channels/member-picker";
import { Link, useNavigate, useBoardParams, useSearch } from "~/lib/router";

import { Conversation } from "./conversation-page";
import {
  composerPlaceholder,
  type DirectConversation,
  type DirectMember,
  MAX_OTHERS,
  peopleFor,
} from "./direct-model";
import { carryFirstMessage, FirstMessage } from "./first-message";
import { useStartDirect } from "./mutations";
import { DIRECT_LIST_ROUTE, DIRECT_ROUTE } from "./paths";
import { directQueries } from "./queries";

/**
 * The conversation these people already have, with its history. What you began writing for them
 * moves into its message box, when that box is empty.
 */
function FoundConversation({
  board,
  conversation,
  me,
}: {
  board: string;
  conversation: DirectConversation;
  me: Me;
}) {
  const navigate = useNavigate();
  const target = draftKeyFor({ board: conversation.key, root: conversation.root });
  useEffect(() => carryFirstMessage(target), [target]);
  return (
    <Conversation
      board={board}
      conversation={conversation}
      me={me}
      // Once you write here, the page is that conversation's, as after a first send.
      onSent={() =>
        void navigate({
          to: DIRECT_ROUTE,
          params: { board, key: conversation.key },
          replace: true,
        })
      }
    />
  );
}

/** ?to=maya,toan as principals. */
export function validateNewMessageSearch(search: Record<string, unknown>): { to: string[] } {
  const raw = typeof search.to === "string" ? search.to : "";
  const handles = raw
    .split(",")
    .map((each) => each.trim().replace(/^@/, "").toLowerCase())
    .filter((each) => /^[a-z][a-z0-9-]{0,31}$/.test(each));
  return { to: [...new Set(handles)].slice(0, MAX_OTHERS).map((handle) => `user:${handle}`) };
}

export function NewMessagePage() {
  const search = useSearch(validateNewMessageSearch);
  // A new ?to= (Message <name> while already here) starts the picker again.
  return <NewMessage key={search.to.join(",")} to={search.to} />;
}

function NewMessage({ to }: { to: string[] }) {
  const board = useBoardParams().board ?? "";
  const me = useMe();
  const [picked, setPicked] = useState<string[]>(() => peopleFor(to, me.principal));
  // With nobody picked: a note to yourself, once asked for.
  const [notes, setNotes] = useState(() => to.length === 1 && to[0] === me.principal);
  const mentionablesQuery = useQuery(q.mentionables(undefined));
  const mentionables = mentionablesQuery.data;
  const options = memberOptions(
    (mentionables ?? []).filter((m) => m.kind === "person"),
    new Set([me.principal]),
  );
  const toId = useId();
  const people = picked.length > 0 || notes ? picked.map((p) => p.slice("user:".length)) : null;
  const found = useQuery(directQueries.find(people));
  // The picked people as members, for the composer's words: "Message Toan Nguyen".
  const members = [me.principal, ...picked].map((principal): DirectMember => {
    const handle = principal.slice("user:".length);
    const option = options.find((each) => each.actor === principal);
    return {
      principal,
      handle,
      name: principal === me.principal ? me.name : (option?.name ?? handle),
      disabled: false,
    };
  });
  const noteToSelf = notes && picked.length === 0;

  return (
    <Page
      crumbs={[
        {
          key: "direct",
          label: "Direct messages",
          link: <Link params={{ board }} to={DIRECT_LIST_ROUTE} />,
        },
        { key: "new", label: "New message" },
      ]}
      scroll={false}
    >
      <div className="flex items-start gap-2 border-b px-4 py-2">
        <span className="pt-2 font-medium text-muted-foreground text-sm" id={toId}>
          To:
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <MemberPicker
            aria-labelledby={toId}
            // The cursor starts in To:, as in Slack, unless ?to= already named someone.
            autoFocus={picked.length === 0 && !notes}
            // A note to yourself shows you in To:, as Slack does.
            me={noteToSelf ? { actor: me.principal, name: me.name } : undefined}
            label={picked.length === 0 ? "Add people" : "Add more"}
            max={MAX_OTHERS}
            onChange={(next) => {
              setPicked(peopleFor(next, me.principal));
              if (next.length > 0) setNotes(false);
            }}
            options={options}
            searchLabel="Search people"
            value={picked}
          />
          {picked.length === 0 && !notes ? (
            <Button
              className="self-start"
              onClick={() => setNotes(true)}
              size="xs"
              variant="ghost-muted"
            >
              <NotebookPenIcon aria-hidden />
              Write a note to yourself
            </Button>
          ) : picked.length >= MAX_OTHERS ? (
            <p className="text-muted-foreground text-xs">
              A conversation has at most 9 people: you and 8 others.
            </p>
          ) : null}
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {people === null ? (
          <p className="p-6 text-muted-foreground text-sm">
            Pick the people to message. You can add up to 8.
          </p>
        ) : found.isError && found.data === undefined ? (
          <ErrorState
            className="py-8"
            error={found.error}
            onRetry={() => void found.refetch()}
            title="Couldn't look up this conversation"
          />
        ) : found.data === undefined ? (
          <RowSkeleton className="px-4 py-3" count={3} label="Looking up" variant="message" />
        ) : found.data ? (
          <FoundConversation board={board} conversation={found.data} me={me} />
        ) : mentionablesQuery.isPending ? (
          // The composer takes its words once ("Message Toan Nguyen"): wait for the names, so
          // a ?to= handle never stands in for one.
          <RowSkeleton className="px-4 py-3" count={3} label="Looking up" variant="message" />
        ) : (
          <StartConversation
            board={board}
            notes={noteToSelf}
            people={people}
            placeholder={composerPlaceholder({ members }, me.principal)}
          />
        )}
      </div>
    </Page>
  );
}

/** The first message of a conversation that does not exist yet: sending it starts one. */
function StartConversation({
  board,
  people,
  notes,
  placeholder,
}: {
  board: string;
  people: string[];
  notes: boolean;
  placeholder: string;
}) {
  const navigate = useNavigate();
  const start = useStartDirect();
  const started = useRef<string | null>(null);
  const filesEnabled = useFilesEnabled();
  const attaching = useRef(false);
  // From a file pick until the conversation's page opens, the first message box is read-only.
  const [locked, setLocked] = useState(false);
  /**
   * Files need the conversation's own board: start it (without a message), put the files and
   * the text written so far into its message box, and open it. The files upload there.
   */
  const attach = (picked: Picked, options: { pasted: boolean }) => {
    if (attaching.current) return;
    attaching.current = true;
    setLocked(true);
    start.mutateAsync({ people }).then(
      (conversation) => {
        attaching.current = false;
        const target = draftKeyFor({ board: conversation.key, root: conversation.root });
        uploads.attach(target, conversation.key, picked, options);
        carryFirstMessage(target);
        void navigate({
          to: DIRECT_ROUTE,
          params: { board, key: conversation.key },
          replace: true,
        });
      },
      () => {
        // The error shows as a toast; the text stays here.
        attaching.current = false;
        setLocked(false);
      },
    );
  };
  const drop = useFileDrop({
    label: "Drop files to send them",
    onFiles: (picked) => attach(picked, { pasted: false }),
    enabled: filesEnabled && !start.isPending,
  });
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col justify-end gap-2 px-4 pt-4 pb-3"
      {...drop.dropProps}
    >
      {drop.overlay}
      <p className="text-muted-foreground text-sm">
        {notes
          ? "Notes to yourself: only you can see them."
          : "This is the start of a new conversation. Only the people in it can see it."}
      </p>
      <FirstMessage
        onSend={async (text, idempotencyKey) => {
          try {
            started.current = (await start.mutateAsync({ people, text, idempotencyKey })).key;
            return true;
          } catch {
            // The error shows as a toast; the text stays, with its key, for another try.
            return false;
          }
        }}
        onSent={() => {
          if (started.current === null) return;
          void navigate({
            to: DIRECT_ROUTE,
            params: { board, key: started.current },
            replace: true,
          });
        }}
        onFiles={attach}
        locked={locked}
        pending={start.isPending}
        people={people.map((handle) => `user:${handle}`)}
        placeholder={placeholder}
      />
    </div>
  );
}
