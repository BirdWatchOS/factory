// One chat at /chat/<sessionId>: the person's messages and the harness's work, oldest first,
// with the composer under them. It follows new rows while you are at the end, shows a working
// line while a chat turn runs, and the composer's Stop asks the running chat turn to stop. The
// composer's footer holds the session's continue limit (continue-limit-menu.tsx) and, read-only,
// what the session runs with: its host, model and auth method, fixed when it started.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (the scroller column with the
// composer under it) and features/chat/thread/thread-view.tsx (the same layout on the board).
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@birdwatch/factory-ui/src/components/agent/message-scroller";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import { ErrorState } from "~/components/error-state";
import { NotFound } from "~/components/not-found";
import { Page } from "~/components/page";
import { RowSkeleton } from "~/components/row-skeleton";
import type { HarnessSession } from "~/data/harness-sessions";
import { JumpToLatest, SCROLL_EDGE_PX } from "~/features/chat/timeline/jump-to-latest";

import { ChatApiError, chatApi, sendErrorText } from "./api";
import { authMethodLabel } from "./auth-method-menu";
import { ChatComposer } from "./chat-composer";
import { ContinueLimitMenu } from "./continue-limit-menu";
import {
  AssistantMessage,
  CHAT_LANE,
  NoticeRow,
  PersonMessage,
  ToolCallRow,
  TurnEndedRow,
  WorkingRow,
} from "./chat-rows";
import { chatMachinesQuery } from "./host-menu";
import { modelLabel } from "./model-menu";
import {
  clearFailedSend,
  peekFailedSend,
  setPendingMessage,
  usePendingMessages,
} from "./pending-store";
import { activeTurn, buildChatRows, type ChatRow, lastSeq, pendingArrived } from "./rows";
import { useChatEvents, useRefreshChatEvents } from "./use-chat-events";

const NO_EVENTS: readonly never[] = [];

/** Space above a row: more before the person's message, little between tool calls. */
function rowGap(row: ChatRow, previous: ChatRow | undefined): string {
  if (!previous) return "pt-4";
  if (row.kind === "person") return "pt-8";
  if (row.kind === "tool" && previous.kind === "tool") return "pt-0";
  if (row.kind === "tool" || previous.kind === "tool") return "pt-2";
  return "pt-4";
}

function RowBody({ row }: { row: ChatRow }) {
  switch (row.kind) {
    case "person":
      return <PersonMessage auto={row.auto} text={row.text} />;
    case "assistant":
      return <AssistantMessage text={row.text} />;
    case "tool":
      return <ToolCallRow item={row.item} />;
    case "ended":
      return row.signInAgain ? (
        <div className="flex flex-col gap-1">
          <TurnEndedRow message={row.message} outcome={row.outcome} />
          <SignInAgainHint />
        </div>
      ) : (
        <TurnEndedRow message={row.message} outcome={row.outcome} />
      );
    case "notice":
      return <NoticeRow level={row.level} message={row.message} />;
  }
}

/** Under a chat turn that failed signing in with the machine's subscription login. */
function SignInAgainHint() {
  return (
    <p className="px-0.5 text-center text-xs leading-5 text-muted-foreground">
      Sign in again in{" "}
      <Link
        className="font-medium text-foreground underline-offset-4 hover:underline"
        to="/settings/machines"
      >
        Settings → Machines
      </Link>
      .
    </p>
  );
}

/**
 * What the session runs with, read-only: "My machine · Claude Opus · Subscription" or
 * "Sandbox · Claude Opus · API key". The machine's name comes from the machines list; a machine
 * missing from it was deleted.
 */
function SessionSettings({ session }: { session: HarnessSession }) {
  const onMachine = session.host === "machine";
  const { data: machineList } = useQuery({
    ...chatMachinesQuery(),
    enabled: onMachine,
    refetchInterval: false,
  });
  let host = "Sandbox";
  if (onMachine) {
    const machine = machineList?.machines.find((each) => each.machineId === session.machineId);
    host = machine?.name ?? (machineList ? "Deleted machine" : "Machine");
  }
  const text = [host, modelLabel(session.model), authMethodLabel(session.authMethod)].join(" · ");
  return (
    <span className="min-w-0 truncate px-1.5 text-xs text-muted-foreground" title={text}>
      {text}
    </span>
  );
}

export function ChatView({ session }: { session: HarnessSession }) {
  return (
    <Page
      bodyClassName="@container"
      crumbs={[
        { key: "chat", label: "Chat", link: <Link to="/chat" /> },
        { key: "session", label: session.title },
      ]}
      scroll={false}
    >
      <MessageScrollerProvider
        autoScroll
        defaultScrollPosition="end"
        key={session.sessionId}
        scrollEdgeThreshold={SCROLL_EDGE_PX}
      >
        <ChatBody
          authMethod={session.authMethod}
          host={session.host}
          settings={
            <>
              <ContinueLimitMenu limit={session.continueLimit} sessionId={session.sessionId} />
              <SessionSettings session={session} />
            </>
          }
          sessionId={session.sessionId}
        />
      </MessageScrollerProvider>
    </Page>
  );
}

function ChatBody({
  sessionId,
  host,
  authMethod,
  settings,
}: {
  sessionId: string;
  host: HarnessSession["host"];
  authMethod: HarnessSession["authMethod"];
  settings: ReactNode;
}) {
  const query = useChatEvents(sessionId);
  const refresh = useRefreshChatEvents();
  const { scrollToEnd } = useMessageScroller();
  const pending = usePendingMessages((state) => state[sessionId]);
  // A first message sent from the new chat page whose chat turn did not start.
  const [failedSend] = useState(() => peekFailedSend(sessionId));
  useEffect(() => {
    clearFailedSend(sessionId);
  }, [sessionId]);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(failedSend?.error ?? null);

  const events = query.data?.events ?? NO_EVENTS;
  const rows = useMemo(() => buildChatRows(events, { authMethod }), [events, authMethod]);
  const shownPending = pending && !pendingArrived(pending, events) ? pending : null;
  const active = activeTurn(events, query.data?.running ?? null);
  const working = active !== null || shownPending !== null;

  const send = async (text: string): Promise<boolean> => {
    setError(null);
    setSending(true);
    const afterSeq = lastSeq(events);
    setPendingMessage(sessionId, { text, turnId: null, afterSeq });
    requestAnimationFrame(() => scrollToEnd({ behavior: "smooth" }));
    try {
      const { turnId } = await chatApi.sendMessage(sessionId, text);
      setPendingMessage(sessionId, { text, turnId, afterSeq });
      return true;
    } catch (failure) {
      setPendingMessage(sessionId, null);
      setError(sendErrorText(failure));
      return false;
    } finally {
      setSending(false);
      refresh(sessionId);
    }
  };

  const stop = () => {
    if (!active) return;
    const turnId = active.turnId;
    setError(null);
    setStopping(turnId);
    chatApi.stop(sessionId).then(
      () => refresh(sessionId),
      (failure: unknown) => {
        refresh(sessionId);
        if (failure instanceof ChatApiError && failure.code === "not_running") return;
        setStopping(null);
        setError(
          failure instanceof ChatApiError
            ? `Couldn't stop the chat turn: ${failure.message}`
            : "Couldn't stop the chat turn. Try again.",
        );
      },
    );
  };

  const notFound = query.error instanceof ChatApiError && query.error.code === "not_found";
  if (notFound) return <ChatNotFound />;

  // A poll that failed after the first read: the rows stay and the poll keeps trying.
  const pollError = !query.isRefetchError
    ? null
    : query.error instanceof ChatApiError && query.error.code === "unauthorized"
      ? sendErrorText(query.error)
      : "Lost touch with the server. Trying again…";

  return (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {query.data === undefined && query.isError ? (
          <ErrorState
            error={query.error}
            onRetry={() => void query.refetch()}
            title="Couldn't load this chat"
          />
        ) : query.data === undefined ? (
          <div className={cn(CHAT_LANE, "pt-4")}>
            <RowSkeleton count={3} label="Loading chat" variant="message" />
          </div>
        ) : (
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent
                aria-busy={working}
                aria-label="Chat"
                className="justify-start gap-0 pb-6"
                role="feed"
              >
                {rows.map((row, index) => (
                  <MessageScrollerItem
                    className={cn(
                      CHAT_LANE,
                      "[contain-intrinsic-size:auto_2rem]",
                      rowGap(row, rows[index - 1]),
                    )}
                    key={row.key}
                    messageId={row.key}
                  >
                    <RowBody row={row} />
                  </MessageScrollerItem>
                ))}
                {shownPending ? (
                  <MessageScrollerItem
                    className={cn(CHAT_LANE, rows.length === 0 ? "pt-4" : "pt-8")}
                    messageId="pending"
                  >
                    <PersonMessage pending text={shownPending.text} />
                  </MessageScrollerItem>
                ) : null}
                {working ? (
                  <MessageScrollerItem className={cn(CHAT_LANE, "pt-3")} messageId="working">
                    <WorkingRow
                      host={host}
                      phase={active ? active.phase : sending ? "sending" : "starting"}
                      since={active?.since ?? null}
                      stopping={active !== null && stopping === active.turnId}
                    />
                  </MessageScrollerItem>
                ) : null}
                {rows.length === 0 && !shownPending && !working ? (
                  <MessageScrollerItem className={cn(CHAT_LANE, "pt-8")} messageId="empty">
                    <p className="text-center text-sm text-muted-foreground">
                      Nothing here yet. Send a message to start.
                    </p>
                  </MessageScrollerItem>
                ) : null}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <JumpToLatest bottom={12} newCount={0} />
          </MessageScroller>
        )}
      </div>
      <div className="chat-composer-lane shrink-0 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <ChatComposer
          autoFocus
          error={error ?? pollError}
          initialText={failedSend?.text}
          onSend={send}
          onStop={stop}
          placeholder={
            working
              ? "Claude Code is working. You can send when it is done."
              : "Message Claude Code"
          }
          sending={sending}
          settings={settings}
          stopping={active !== null && stopping === active.turnId}
          working={working}
        />
      </div>
    </>
  );
}

/** A chat that is missing or belongs to someone else. */
export function ChatNotFound() {
  return (
    <NotFound
      action={
        <Button render={<Link to="/chat" />} size="sm">
          New chat
        </Button>
      }
      description="This chat doesn't exist, or it belongs to someone else."
      title="Chat not found"
    />
  );
}
