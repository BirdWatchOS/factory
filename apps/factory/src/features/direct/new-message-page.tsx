"use client";
// New message (D152) at /board/<b>/dm/new: a To: picker of people (up to 8 others, never agents
// or services), then the conversation. As soon as To: changes, direct.find looks up the
// conversation these people already have: its history shows below at once and the composer
// sends into it. When there is none, the first send starts it (direct.start) and opens it.
// ?to=maya,toan fills To: (Mod+K "Message <name>", the member list's "Add people…").
// At phone width it fills the screen: To: on top, history below, the composer at the bottom.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { useQuery } from "@tanstack/react-query";
import { NotebookPenIcon, SendIcon } from "lucide-react";
import { useId, useState } from "react";

import { ErrorState } from "~/components/error-state";
import { Page } from "~/components/page";
import { RowSkeleton } from "~/components/row-skeleton";
import { q, useMe } from "~/data/queries";
import { memberOptions } from "~/features/channels/channel-model";
import { MemberPicker } from "~/features/channels/member-picker";
import { Link, useNavigate, useParams, useSearch } from "~/lib/router";

import { Conversation } from "./conversation-page";
import { MAX_OTHERS, peopleFor } from "./direct-model";
import { useStartDirect } from "./mutations";
import { DIRECT_LIST_ROUTE, DIRECT_ROUTE } from "./paths";
import { directQueries } from "./queries";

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
          <Conversation board={board} conversation={found.data} me={me} />
        ) : (
          <FirstMessage board={board} people={people} notes={notes && picked.length === 0} />
        )}
      </div>
    </Page>
  );
}

/** The first message of a conversation that does not exist yet: sending it starts one. */
function FirstMessage({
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
  const [text, setText] = useState("");
  const send = () => {
    if (text.trim() === "" || start.isPending) return;
    start.mutate(
      { people, text },
      {
        onSuccess: (conversation) =>
          void navigate({
            to: DIRECT_ROUTE,
            params: { board, key: conversation.key },
            replace: true,
          }),
      },
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-2 p-4">
      <p className="text-muted-foreground text-sm">
        {notes
          ? "Notes to yourself: only you can see them."
          : "This is the start of a new conversation. Only the people in it can see it."}
      </p>
      <div className="flex items-end gap-2">
        <Textarea
          aria-label="Message"
          autoFocus
          disabled={start.isPending}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          placeholder={notes ? "Jot something down" : "Write a message"}
          value={text}
        />
        <Button
          aria-label="Send"
          disabled={text.trim() === "" || start.isPending}
          onClick={send}
          size="icon"
        >
          <SendIcon aria-hidden />
        </Button>
      </div>
    </div>
  );
}
