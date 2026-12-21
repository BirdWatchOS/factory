"use client";
// New message (D152) at /board/<b>/dm/new: a To: picker of people (up to 8 others, never agents
// or services), then the conversation. As soon as To: changes, direct.find looks up the
// conversation these people already have: its history shows below at once and the composer
// sends into it, with what you began writing moved into its box. When there is none, the first
// message is written in the composer card (first-message.tsx), kept as a draft through changes
// to To:, and its send starts the conversation (direct.start) and opens it.
// ?to=maya,toan fills To: (Mod+K "Message <name>", the member list's "Add people…").
// At phone width it fills the screen: To: on top, history below, the composer at the bottom.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { NotebookPenIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { ErrorState } from "~/components/error-state";
import { Page } from "~/components/page";
import { RowSkeleton } from "~/components/row-skeleton";
import { type Me, q, useMe } from "~/data/queries";
import { draftKeyFor } from "~/features/chat/composer/drafts-store";
import { memberOptions } from "~/features/channels/channel-model";
import { MemberPicker } from "~/features/channels/member-picker";
import { Link, useNavigate, useParams, useSearch } from "~/lib/router";

import { Conversation } from "./conversation-page";
import { type DirectConversation, MAX_OTHERS, peopleFor } from "./direct-model";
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
  const target = draftKeyFor({ board: conversation.key, root: conversation.root });
  useEffect(() => carryFirstMessage(target), [target]);
  return <Conversation board={board} conversation={conversation} me={me} />;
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
  const board = useParams().board ?? "";
  const me = useMe();
  const [picked, setPicked] = useState<string[]>(() => peopleFor(to, me.principal));
  // With nobody picked: a note to yourself, once asked for.
  const [notes, setNotes] = useState(() => to.length === 1 && to[0] === me.principal);
  const { data: mentionables } = useQuery(q.mentionables(undefined));
  const options = memberOptions(
    (mentionables ?? []).filter((m) => m.kind === "person"),
    new Set([me.principal]),
  );
  const toId = useId();
  const people = picked.length > 0 || notes ? picked.map((p) => p.slice("user:".length)) : null;
  const found = useQuery(directQueries.find(people));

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
        ) : (
          <StartConversation board={board} notes={notes && picked.length === 0} people={people} />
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
}: {
  board: string;
  people: string[];
  notes: boolean;
}) {
  const navigate = useNavigate();
  const start = useStartDirect();
  const started = useRef<string | null>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-2 px-4 pt-4 pb-3">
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
        pending={start.isPending}
        people={people.map((handle) => `user:${handle}`)}
        placeholder={notes ? "Jot something down" : "Write a message"}
      />
    </div>
  );
}
