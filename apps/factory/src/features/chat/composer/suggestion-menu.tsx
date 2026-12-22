// The @ and : menus, docked above the composer card. The task description's # and / menus
// (features/tasks/description) use the same list. The editor keeps focus; the arrows, Ctrl+N/P,
// Enter and Tab reach the menu through the Suggestion plugin (use-trigger-state.ts).
// After t3code@cba2f06 apps/web/src/components/chat/ComposerCommandMenu.tsx.
import { ComposerBanner } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBanner";
import { DeferredComposerCommandMenuLayer } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerCommandMenuLayer";
import { resolveComposerMenuActiveItemId } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/composerMenuHighlight";
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  CommandList,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/command";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { announce } from "@birdwatch/factory-ui/src/vendor/t3code/lib/announce";
import { useQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { Avatar } from "~/components/avatar";
import { ActorName, AgentTag } from "~/components/actor-name";
import { type Mentionable, q } from "~/data/queries";
import { channelQueries } from "~/features/channels/queries";
import { useParams } from "~/lib/router";
import { actorParts } from "~/lib/board";

import { searchEmoji, useEmojiIndex } from "./emoji-names";
import type { EmojiPick } from "./extensions/emoji-suggestion";
import type { MentionPick } from "./extensions/mention";
import { MAX_MENTIONS, memberPrincipals, rankMentionables } from "./mention-rank";
import { type TriggerState, type TriggerStore, useTriggerState } from "./use-trigger-state";

const MAX_ITEMS = MAX_MENTIONS;

/**
 * Where a composer writes, so the @ menu can put its people first: a channel, or a direct message
 * conversation (D152), whose menu lists people only, its members first.
 */
export type MentionScope =
  | { board: string; channel: string; agent?: string | undefined }
  | { members: readonly string[]; label: string; peopleOnly: true }
  /**
   * A task that has or had a run (D150): "Claude (agent on this task)", the run's actor, comes
   * first, and everyone the menu offered before follows, ranked as before. With a channel too,
   * the channel's variant above carries `agent`.
   */
  | { agent: string };

/**
 * The @ menu's scope for a reply box: the box's own scope (a direct message's members, or a
 * task's agent) on top of the root's channel. A task's agent keeps the channel's ranking.
 */
export function resolveMentionScope(
  own: MentionScope | undefined,
  board: string,
  channel: string | null,
): MentionScope | null {
  const base: MentionScope | null = channel ? { board, channel } : null;
  if (!own) return base;
  if ("agent" in own && !("channel" in own) && base) return { ...base, agent: own.agent };
  return own;
}

/**
 * The @ menu's rows: the task's agent first when the query reaches it, then the people, agents
 * and services the menu offers anyway (rankMentionables), the agent's own row left out of them.
 */
export function mentionChoices({
  list,
  query,
  members = null,
  peopleOnly = false,
  agent = null,
}: {
  list: readonly Mentionable[];
  query: string;
  members?: ReadonlySet<string> | null;
  peopleOnly?: boolean;
  agent?: string | null;
}): { agentId: string | null; items: Mentionable[] } {
  const shown = list.filter(
    (m) => (!peopleOnly || m.kind === "person") && (agent === null || m.actor !== agent),
  );
  return {
    agentId: agent !== null && !peopleOnly && agentMatches(query) ? agent : null,
    items: rankMentionables(shown, query, members),
  };
}

/** The @ menu's row for a task's agent. */
export const TASK_AGENT_LABEL = "Claude (agent on this task)";

/** Whether the typed query reaches the task's agent row: "", "c", "cla", "agent", "@claude". */
export function agentMatches(query: string): boolean {
  const typed = query.trim().toLowerCase();
  return typed === "" || "claude".startsWith(typed) || "agent".startsWith(typed);
}

export interface MenuEntry {
  id: string;
  group: string | null;
  content: ReactNode;
}

/** One source, so a newer word about the menu replaces one not yet spoken. */
const MENU_ANNOUNCE_SOURCE = "suggestion-menu";

/** What a screen reader hears as the menu opens or its rows change: "Tasks: 5 suggestions…". */
export function menuAnnouncement(label: string, count: number, emptyText: string): string {
  if (count === 0) return emptyText || `${label}: no suggestions`;
  return `${label}: ${count} ${count === 1 ? "suggestion" : "suggestions"}, use the arrow keys to choose`;
}

function optionId(listId: string, itemId: string): string {
  return `${listId}-${encodeURIComponent(itemId)}`;
}

/** Hands the menu's keys to the editor's Suggestion plugin while the menu shows items. */
export function useMenuKeys(
  trigger: TriggerStore,
  ids: string[],
  activeId: string | null,
  setActive: (id: string) => void,
  pick: (id: string) => void,
) {
  useEffect(() => {
    if (ids.length === 0) {
      trigger.setKeys(null);
      return;
    }
    trigger.setKeys({
      move: (delta) => {
        const at = activeId === null ? -1 : ids.indexOf(activeId);
        const next = ids[(at + delta + ids.length) % ids.length];
        if (next !== undefined) setActive(next);
      },
      pick: () => {
        if (activeId === null) return false;
        pick(activeId);
        return true;
      },
    });
    return () => trigger.setKeys(null);
  }, [trigger, ids, activeId, setActive, pick]);
}

/** The highlighted row: kept while the query stays the same, else the first row. */
export function useHighlight(query: string, ids: string[]) {
  const [highlight, setHighlight] = useState<{ id: string | null; query: string }>({
    id: null,
    query,
  });
  const activeId = resolveComposerMenuActiveItemId({
    items: ids.map((id) => ({ id })),
    highlightedItemId: highlight.id,
    currentSearchKey: query,
    highlightedSearchKey: highlight.query,
  });
  const setActive = (id: string) => setHighlight({ id, query });
  return { activeId, setActive };
}

export function MenuList({
  editor,
  anchor,
  label,
  entries,
  activeId,
  onHighlight,
  onPick,
  emptyText,
}: {
  editor: Editor;
  anchor: HTMLElement | null;
  label: string;
  entries: MenuEntry[];
  activeId: string | null;
  onHighlight: (id: string) => void;
  onPick: (id: string) => void;
  emptyText: string;
}) {
  const listId = useId();
  const surfaceRef = useRef<HTMLDivElement>(null);

  // Keeps the highlighted row in view as the arrows move it.
  useLayoutEffect(() => {
    if (activeId === null) return;
    surfaceRef.current
      ?.querySelector(`[data-composer-item-id="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  // The editor keeps focus, so it names the list and the highlighted row for screen readers. The
  // editors are textboxes (with aria-haspopup="listbox"), which may not carry aria-expanded, so
  // the list's opening, its number of rows and its closing are said in the polite live region.
  const count = entries.length;
  useEffect(() => {
    announce(menuAnnouncement(label, count, emptyText), MENU_ANNOUNCE_SOURCE);
  }, [label, count, emptyText]);
  useEffect(() => () => announce("Suggestions closed", MENU_ANNOUNCE_SOURCE), []);
  useEffect(() => {
    const dom = editor.view.dom;
    dom.setAttribute("aria-controls", listId);
    if (activeId === null) dom.removeAttribute("aria-activedescendant");
    else dom.setAttribute("aria-activedescendant", optionId(listId, activeId));
    return () => {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
    };
  }, [editor, listId, activeId]);

  const groups: Array<{ name: string | null; entries: MenuEntry[] }> = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last && last.name === entry.group) last.entries.push(entry);
    else groups.push({ name: entry.group, entries: [entry] });
  }

  return (
    <DeferredComposerCommandMenuLayer anchor={anchor} open>
      <Command autoHighlight={false} mode="none">
        <ComposerBanner.Surface
          className="flex min-h-0 w-full flex-col overflow-hidden pb-(--chat-composer-attachment-overlap)"
          data-composer-command-drawer="true"
          ref={surfaceRef}
        >
          {entries.length > 0 ? (
            <CommandList
              aria-label={label}
              className="min-h-0 scroll-pb-6"
              id={listId}
              scrollAreaClassName="max-h-72"
            >
              {groups.map((group) => (
                <CommandGroup key={group.name ?? "items"}>
                  {group.name ? <CommandGroupLabel>{group.name}</CommandGroupLabel> : null}
                  {group.entries.map((entry) => (
                    <CommandItem
                      active={entry.id === activeId}
                      aria-selected={entry.id === activeId}
                      data-composer-item-id={entry.id}
                      key={entry.id}
                      onClick={() => onPick(entry.id)}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseMove={() => {
                        if (entry.id !== activeId) onHighlight(entry.id);
                      }}
                      render={<div id={optionId(listId, entry.id)} />}
                      value={entry.id}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2 text-xs">
                        {entry.content}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          ) : (
            <div className="px-5 pt-3.5 pb-7">
              <p className="text-muted-foreground text-xs">{emptyText}</p>
            </div>
          )}
        </ComposerBanner.Surface>
      </Command>
    </DeferredComposerCommandMenuLayer>
  );
}

// ---------- @ people and agents ----------

const GROUP_NAME: Record<Mentionable["kind"], string> = {
  person: "People",
  agent: "Agents",
  service: "Services",
};

/** `outside`: the channel ("# eng") a non-member is not in; their row shows dimmed. */
function MentionRow({
  mentionable,
  outside,
}: {
  mentionable: Mentionable;
  outside: string | null;
}) {
  return (
    <>
      <Avatar
        actor={mentionable.actor}
        className={cn(outside && "opacity-60")}
        kind={mentionable.kind}
        size="xs"
      />
      {/* compact: one Agent tag per row, after the handle, even for agents without a "via". */}
      <ActorName
        actor={mentionable.actor}
        compact
        name={mentionable.name}
        className={cn("font-medium", outside && "text-muted-foreground")}
      />
      <span className="min-w-0 truncate text-muted-foreground">@{mentionable.handle}</span>
      {mentionable.kind === "agent" ? <AgentTag className="shrink-0" /> : null}
      {outside ? (
        <span className="ms-auto shrink-0 font-normal text-2xs text-muted-foreground">
          not in {outside}
        </span>
      ) : null}
    </>
  );
}

interface MentionMenuProps {
  state: TriggerState;
  trigger: TriggerStore;
  editor: Editor;
  anchor: HTMLElement | null;
}

/** The @ menu inside a channel: its members come first. */
function ChannelMentionMenu({
  scope,
  ...props
}: MentionMenuProps & { scope: Extract<MentionScope, { channel: string }> }) {
  const { data } = useQuery(channelQueries.members(scope.board, scope.channel));
  return (
    <MentionMenu
      {...props}
      agent={scope.agent ?? null}
      channel={`#${scope.channel}`}
      members={memberPrincipals(data)}
    />
  );
}

function MentionMenu({
  state,
  trigger,
  editor,
  anchor,
  members = null,
  channel = null,
  peopleOnly = false,
  agent = null,
}: MentionMenuProps & {
  members?: ReadonlySet<string> | null;
  channel?: string | null;
  /** People only, never agents or services (a direct message). */
  peopleOnly?: boolean;
  /** A task's run actor, listed first as "Claude (agent on this task)". */
  agent?: string | null;
}) {
  const { data, isPending } = useQuery(q.mentionables(useParams().board));
  const { agentId, items } = mentionChoices({
    list: data ?? [],
    query: state.query,
    members,
    peopleOnly,
    agent,
  });
  const ids = [...(agentId ? [agentId] : []), ...items.map((m) => m.actor)];
  const { activeId, setActive } = useHighlight(state.query, ids);
  const pick = (id: string) => {
    const picked: MentionPick = { id, label: actorParts(id).name };
    state.pick(picked);
  };
  useMenuKeys(trigger, ids, activeId, setActive, pick);
  const entries: MenuEntry[] = [
    ...(agentId
      ? [
          {
            id: agentId,
            group: "This task",
            content: (
              <>
                <Avatar actor={agentId} kind="agent" size="xs" />
                <span className="min-w-0 truncate font-medium">{TASK_AGENT_LABEL}</span>
                <AgentTag className="shrink-0" />
              </>
            ),
          },
        ]
      : []),
    ...items.map((m) => ({
      id: m.actor,
      group: GROUP_NAME[m.kind],
      content: (
        <MentionRow
          mentionable={m}
          outside={members && !members.has(m.principal) ? channel : null}
        />
      ),
    })),
  ];
  return (
    <MenuList
      activeId={activeId}
      anchor={anchor}
      editor={editor}
      emptyText={isPending ? "Loading people…" : "No one by that name."}
      entries={entries}
      label="People and agents"
      onHighlight={setActive}
      onPick={pick}
    />
  );
}

// ---------- : emoji ----------

function EmojiMenu({
  state,
  trigger,
  editor,
  anchor,
}: {
  state: TriggerState;
  trigger: TriggerStore;
  editor: Editor;
  anchor: HTMLElement | null;
}) {
  const index = useEmojiIndex();
  const items = index ? searchEmoji(index, state.query, MAX_ITEMS) : [];
  const ids = items.map((item) => item.id);
  const { activeId, setActive } = useHighlight(state.query, ids);
  const pick = (id: string) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const picked: EmojiPick = { glyph: item.glyph };
    state.pick(picked);
  };
  useMenuKeys(trigger, ids, activeId, setActive, pick);
  // Not every ":" starts an emoji, so no matches means no menu.
  if (items.length === 0) return null;
  const entries: MenuEntry[] = items.map((item) => ({
    id: item.id,
    group: null,
    content: (
      <>
        <span aria-hidden="true" className="font-emoji text-base leading-none">
          {item.glyph}
        </span>
        <span className="min-w-0 truncate font-medium">:{item.id}:</span>
      </>
    ),
  }));
  return (
    <MenuList
      activeId={activeId}
      anchor={anchor}
      editor={editor}
      emptyText=""
      entries={entries}
      label="Emoji"
      onHighlight={setActive}
      onPick={pick}
    />
  );
}

/** Whichever menu the open trigger calls for, or nothing. */
export function SuggestionMenu({
  editor,
  trigger,
  anchor,
  scope = null,
}: {
  editor: Editor | null;
  trigger: TriggerStore;
  anchor: HTMLElement | null;
  /** The channel written in, when known. */
  scope?: MentionScope | null;
}) {
  const state = useTriggerState(trigger);
  if (!state || !editor) return null;
  if (state.kind === "mention") {
    if (scope && "agent" in scope && !("channel" in scope)) {
      return (
        <MentionMenu
          agent={scope.agent}
          anchor={anchor}
          editor={editor}
          key="mention"
          state={state}
          trigger={trigger}
        />
      );
    }
    if (scope && "members" in scope) {
      return (
        <MentionMenu
          anchor={anchor}
          channel={scope.label}
          editor={editor}
          key="mention"
          members={new Set(scope.members)}
          peopleOnly={scope.peopleOnly}
          state={state}
          trigger={trigger}
        />
      );
    }
    return scope ? (
      <ChannelMentionMenu
        anchor={anchor}
        editor={editor}
        key="mention"
        scope={scope}
        state={state}
        trigger={trigger}
      />
    ) : (
      <MentionMenu anchor={anchor} editor={editor} key="mention" state={state} trigger={trigger} />
    );
  }
  if (state.kind !== "emoji") return null;
  return <EmojiMenu anchor={anchor} editor={editor} key="emoji" state={state} trigger={trigger} />;
}
