// /chat: a new chat. The first message creates the session, starts Claude Code in the
// session's own sandbox, and opens the chat at /chat/<sessionId>. When the session was made but
// its first turn did not start, the chat opens all the same and shows what went wrong there.
// After t3code@cba2f06 apps/web/src/components/chat/DraftHeroHeadline.tsx (the empty chat's
// heading above the composer).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Page } from "~/components/page";

import { ChatApiError, chatApi, sendErrorText } from "./api";
import { ChatComposer } from "./chat-composer";
import { CHAT_LANE, PersonMessage, WorkingRow } from "./chat-rows";
import { setFailedSend, setPendingMessage } from "./pending-store";
import { useRefreshChatEvents } from "./use-chat-events";

export function NewChat() {
  const navigate = useNavigate();
  const refresh = useRefreshChatEvents();
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (text: string): Promise<boolean> => {
    setError(null);
    setSent(text);
    try {
      const { sessionId, turnId } = await chatApi.createSession(text);
      setPendingMessage(sessionId, { text, turnId, afterSeq: 0 });
      refresh(sessionId);
      await navigate({ to: "/chat/$sessionId", params: { sessionId } });
      return true;
    } catch (failure) {
      const errorText = sendErrorText(failure);
      // The chat exists now, so sending again from here would make another one: open it instead.
      if (failure instanceof ChatApiError && failure.sessionId !== null) {
        const { sessionId } = failure;
        setFailedSend(sessionId, { text, error: errorText });
        refresh(sessionId);
        await navigate({ to: "/chat/$sessionId", params: { sessionId } });
        return true;
      }
      setSent(null);
      setError(errorText);
      return false;
    }
  };

  return (
    <Page
      bodyClassName="@container"
      crumbs={[
        { key: "chat", label: "Chat", link: <Link to="/chat" /> },
        { key: "new", label: "New chat" },
      ]}
      scroll={false}
    >
      <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto py-6">
        <div className={cn(CHAT_LANE, "flex flex-col gap-3")}>
          {sent === null ? (
            <div className="flex flex-col items-center gap-1.5 text-center">
              <h2 className="text-xl font-semibold tracking-tight">
                What should Claude Code work on?
              </h2>
              <p className="max-w-md text-balance text-sm text-muted-foreground">
                Each chat runs Claude Code in a sandbox of its own, where it can run commands and
                change files. Come back to a chat later and it carries on where it left off.
              </p>
            </div>
          ) : (
            <>
              <PersonMessage pending text={sent} />
              <WorkingRow phase="sending" />
            </>
          )}
        </div>
      </div>
      <div className="chat-composer-lane shrink-0 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <ChatComposer
          autoFocus
          error={error}
          onSend={send}
          placeholder="Message Claude Code"
          sending={sent !== null}
          working={false}
        />
      </div>
    </Page>
  );
}
