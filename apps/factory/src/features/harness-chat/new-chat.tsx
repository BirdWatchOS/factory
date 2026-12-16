// /chat: a new chat. The person picks the host (a sandbox of its own or their machine), the model
// and, on a machine, the auth method in the composer's footer; the last picks are remembered in
// this browser. The first message creates the session with them, starts its first chat turn, and
// opens the chat at /chat/<sessionId>. When the session was made but its first chat turn did not
// start, the chat opens all the same and shows what went wrong there.
// After t3code@cba2f06 apps/web/src/components/chat/DraftHeroHeadline.tsx (the empty chat's
// heading above the composer).
import type { AuthMethod } from "@birdwatch/factory-harness-provider";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState, useSyncExternalStore } from "react";

import { Page } from "~/components/page";
import { q } from "~/data/queries";
import type { HostRef } from "~/harness/hosts";
import type { MachineView } from "~/harness/machine-api-types";

import { ChatApiError, chatApi, createErrorText, type NewChatSettings } from "./api";
import { AuthMethodMenu, subscriptionReady } from "./auth-method-menu";
import { ChatComposer } from "./chat-composer";
import { CHAT_LANE, PersonMessage, WorkingRow } from "./chat-rows";
import { chatMachinesKey, chatMachinesQuery, HostMenu, ownMachines } from "./host-menu";
import { CHAT_HARNESS, ModelMenu } from "./model-menu";
import { setFailedSend, setPendingMessage } from "./pending-store";
import { useRefreshChatEvents } from "./use-chat-events";

// ---------- the last picks, kept in localStorage ----------

/** What the person last picked. Each is checked against what exists before it is used. */
interface StoredPicks {
  host: HostRef;
  model: string;
  authMethod: AuthMethod;
}

const PICKS_KEY = "factory.chat.picks";

const DEFAULT_PICKS: StoredPicks = {
  host: { kind: "sandbox" },
  model: CHAT_HARNESS.defaultModel,
  authMethod: "api_key",
};

/** The stored picks, with the default for anything missing or malformed. */
function parsePicks(raw: string | null): StoredPicks {
  if (raw === null) return DEFAULT_PICKS;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_PICKS;
  }
  if (value === null || typeof value !== "object") return DEFAULT_PICKS;
  const stored = value as { host?: unknown; model?: unknown; authMethod?: unknown };
  const host = stored.host as { kind?: unknown; machineId?: unknown } | null | undefined;
  return {
    host:
      host?.kind === "machine" && typeof host.machineId === "string"
        ? { kind: "machine", machineId: host.machineId }
        : DEFAULT_PICKS.host,
    model: CHAT_HARNESS.models.some((model) => model.id === stored.model)
      ? (stored.model as string)
      : DEFAULT_PICKS.model,
    authMethod: stored.authMethod === "subscription" ? "subscription" : "api_key",
  };
}

const pickListeners = new Set<() => void>();

function subscribePicks(listener: () => void): () => void {
  pickListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    pickListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readPicks(): string | null {
  try {
    return window.localStorage.getItem(PICKS_KEY);
  } catch {
    return null;
  }
}

/** The server render and the first browser render use the defaults, so hydration matches. */
const readServerPicks = (): string | null => null;

function savePicks(picks: StoredPicks) {
  try {
    window.localStorage.setItem(PICKS_KEY, JSON.stringify(picks));
  } catch {
    // Storage is full or blocked: the pick holds until the page closes.
  }
  for (const listener of pickListeners) listener();
}

// ---------- the page ----------

/** The intro's word on a machine that is not running: the chat turn's workflow run starts it. */
function startNote(power: MachineView["power"]): string {
  if (power === "stopped" || power === "absent") {
    return " The machine is stopped now. It starts when you send, which can take a few minutes.";
  }
  if (power === "stopping") {
    return " The machine is stopping now. It starts again when you send, which can take a few minutes.";
  }
  return "";
}

export function NewChat() {
  const navigate = useNavigate();
  const refresh = useRefreshChatEvents();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: me } = useSuspenseQuery(q.me());
  const { data: machineList } = useQuery(chatMachinesQuery());
  const stored = parsePicks(useSyncExternalStore(subscribePicks, readPicks, readServerPicks));
  const machines = ownMachines(machineList, me?.principal ?? null);
  const storedHost = stored.host;
  const machine =
    storedHost.kind === "machine"
      ? (machines.find((each) => each.machineId === storedHost.machineId) ?? null)
      : null;
  // What the menus show is what is sent: a machine that is gone falls back to the sandbox, and a
  // subscription needs the machine's subscription login signed in.
  const settings: NewChatSettings = {
    host: machine ? { kind: "machine", machineId: machine.machineId } : { kind: "sandbox" },
    model: stored.model,
    authMethod:
      machine && subscriptionReady(machine) && stored.authMethod === "subscription"
        ? "subscription"
        : "api_key",
  };
  const pick = (change: Partial<StoredPicks>) => savePicks({ ...stored, ...change });

  const send = async (text: string): Promise<boolean> => {
    setError(null);
    setSent(text);
    try {
      const { sessionId, turnId } = await chatApi.createSession(text, settings);
      setPendingMessage(sessionId, { text, turnId, afterSeq: 0 });
      refresh(sessionId);
      await navigate({ to: "/chat/$sessionId", params: { sessionId } });
      return true;
    } catch (failure) {
      const errorText = createErrorText(failure);
      // The chat exists now, so sending again from here would make another one: open it instead.
      if (failure instanceof ChatApiError && failure.sessionId !== null) {
        const { sessionId } = failure;
        setFailedSend(sessionId, { text, error: errorText });
        refresh(sessionId);
        await navigate({ to: "/chat/$sessionId", params: { sessionId } });
        return true;
      }
      // The picked machine may be gone, or the server's settings changed: read them again.
      void queryClient.invalidateQueries({ queryKey: chatMachinesKey });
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
                {machine ? (
                  <>
                    This chat runs Claude Code on your machine{" "}
                    <span className="font-medium text-foreground">{machine.name}</span>, where it
                    can run commands and change files.
                    {startNote(machine.power)} Come back to the chat later and it carries on where
                    it left off.
                  </>
                ) : (
                  "This chat runs Claude Code in a sandbox of its own, where it can run commands and change files. Come back to the chat later and it carries on where it left off."
                )}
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
          settings={
            <div className="flex min-w-0 flex-wrap items-center gap-0.5">
              <HostMenu
                machines={machines}
                onChange={(host) => pick({ host })}
                value={settings.host}
              />
              <ModelMenu onChange={(model) => pick({ model })} value={settings.model} />
              <AuthMethodMenu
                machine={machine}
                onChange={(authMethod) => pick({ authMethod })}
                value={settings.authMethod}
              />
            </div>
          }
          working={false}
        />
      </div>
    </Page>
  );
}
