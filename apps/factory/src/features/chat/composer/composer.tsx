// The composer: a Tiptap editor in the composer card. Enter sends at once (the message shows
// dimmed until the server has it); drafts are kept per channel and per thread.
// After t3code@cba2f06 apps/web/src/components/chat/ChatComposer.tsx (the form, banner dock and
// footer) and apps/web/src/components/ChatView.tsx (the surface around it).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { ComposerBanner } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBanner";
import {
  ComposerBannerStack,
  type ComposerBannerStackItem,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBannerStack";
import { ComposerControl } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerControl";
import { ComposerPromptLengthValidation } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerPromptLengthValidation";
import {
  composerMainSurfaceClassName,
  ComposerSurface,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerSurface";
import {
  ReadOnlyComposerBar,
  ReadOnlyComposerLead,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ReadOnlyComposerBar";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useDebouncer } from "@tanstack/react-pacer";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useEditorState } from "@tiptap/react";
import { AtSignIcon, LockIcon, SmileIcon, TypeIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { EmojiPicker } from "~/components/emoji-picker";
import { q, useMe } from "~/data/queries";
import { newKey } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";

import { useComposerBanners } from "./banners";
import {
  type ComposerMode,
  type ComposerTarget,
  draftKeyFor,
  drafts,
  useDraftsHydrated,
  useDraftsStore,
} from "./drafts-store";
import {
  ComposerEditorContent,
  EDITOR_CLASS,
  getComposerMarkdown,
  loadMarkdown,
  refreshPlaceholder,
  serializeDoc,
  useComposerEditor,
} from "./editor";
import { isEditorShown, useEditingStore } from "./editing-store";
import { noteComposerFocus, registerComposer } from "./focus-registry";
import { FormattingToolbar } from "./formatting-toolbar";
import { fetchLastOwnMessage, lastOwnMessageInCache } from "./last-message";
import { isTooLong, LengthCounter, lengthError } from "./length-counter";
import { type LinkDraft, linkDraftAt, LinkPopover } from "./link-popover";
import { ModeSelect } from "./mode-select";
import { dismissMentionWarnings, lastSentId, useSend } from "./send";
import { SendButton } from "./send-button";
import { type MentionScope, SuggestionMenu } from "./suggestion-menu";
import { createTriggerStore } from "./use-trigger-state";

export interface ComposerProps {
  target: ComposerTarget;
  /** "Message #general" or "Reply…". Task mode shows "Describe the task…" instead. */
  placeholder: string;
  /** Focus on mount (not on touch screens, where it would open the keyboard). */
  autoFocus?: boolean;
  /** Offer "Task" next to "Message". Channels only. */
  allowTask?: boolean;
  /**
   * Esc in the composer when none of its own menus or popups is open. `empty`: the box holds
   * no text. Return true when the key was used (marking the channel read, closing the thread);
   * it then does nothing else.
   */
  onEscape?: (state: { empty: boolean }) => boolean;
}

const EDITOR_HEIGHT = "max-h-52 min-h-[calc(2lh+--spacing(2))]";
const TASK_PLACEHOLDER = "Describe the task…";

/** The composer card: banners, optional formatting row, the editor and the footer. */
function ComposerCard({
  banners,
  toolbar,
  body,
  bodyRef,
  validation,
  footerStart,
  footerEnd,
  onSubmit,
  children,
}: {
  banners: ComposerBannerStackItem[];
  toolbar?: ReactNode;
  body: ReactNode;
  bodyRef?: (element: HTMLDivElement | null) => void;
  validation?: string | null;
  footerStart?: ReactNode;
  footerEnd: ReactNode;
  onSubmit?: () => void;
  children?: ReactNode;
}) {
  return (
    <ComposerSurface.Shell>
      <ComposerSurface.Host>
        <form
          className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
          data-chat-composer-form="true"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit?.();
          }}
        >
          <ComposerBanner.Dock>
            <ComposerBanner.Column>
              <ComposerBannerStack items={banners} />
            </ComposerBanner.Column>
          </ComposerBanner.Dock>
          <div className="relative">
            <div className={composerMainSurfaceClassName()} data-chat-composer-main-surface="true">
              <div className="rounded-2xl" data-chat-composer-surface="true">
                {toolbar}
                <div
                  className="relative px-4 pt-3.5 pb-2 sm:pt-4"
                  data-chat-composer-body="true"
                  ref={bodyRef}
                >
                  {body}
                </div>
                <ComposerPromptLengthValidation message={validation ?? null} />
                <div
                  className="flex min-w-0 flex-nowrap items-center gap-1 overflow-visible px-2 pb-2"
                  data-chat-composer-footer="true"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-0.5">{footerStart}</div>
                  <div className="flex shrink-0 items-center gap-2">{footerEnd}</div>
                </div>
              </div>
            </div>
          </div>
          {children}
        </form>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}

/** What shows before the editor exists (server render, hydration): the same size, no input. */
function PlaceholderBody({ text }: { text: string }) {
  return (
    <div aria-hidden="true" className={cn(EDITOR_CLASS, EDITOR_HEIGHT, "text-placeholder")}>
      {text}
    </div>
  );
}

const NO_BANNERS: ComposerBannerStackItem[] = [];

function ComposerPlaceholder({ placeholder }: { placeholder: string }) {
  return (
    <ComposerCard
      banners={NO_BANNERS}
      body={<PlaceholderBody text={placeholder} />}
      footerEnd={<SendButton disabled mode="message" />}
    />
  );
}

function ReadOnlyComposer({ text }: { text: string }) {
  return (
    <ComposerSurface.Shell>
      <ComposerSurface.Host>
        <ReadOnlyComposerBar>
          <ReadOnlyComposerLead>
            <LockIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{text}</span>
          </ReadOnlyComposerLead>
        </ReadOnlyComposerBar>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}

interface ReadyProps {
  target: ComposerTarget;
  draftKey: string;
  placeholder: string;
  autoFocus: boolean;
  allowTask: boolean;
  onEscape?: ((state: { empty: boolean }) => boolean) | undefined;
  /** The channel written in: the target's, or a thread root's once it has loaded. */
  channel?: string | null;
}

type Search = Record<string, unknown>;

/**
 * Where to go to see message `id` when no row on screen shows it: in a thread, the reply in the
 * thread panel; in a channel, ?message= (the timeline loads older pages to find it), or the
 * message as a thread when a thread panel is open (?message= would point into that thread).
 */
function revealSearch(target: ComposerTarget, id: string): (prev: Search) => Search {
  if ("root" in target) return threadSearch(target.root, id);
  const open = threadSearch(id);
  return (prev) => (prev.thread === undefined ? { ...prev, message: Number(id) } : open(prev));
}

/** The newer of two message ids (message numbers grow). */
function newerId(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return a ?? b;
  return Number(b) > Number(a) ? b : a;
}

function LiveComposer({
  target,
  draftKey,
  placeholder,
  autoFocus,
  allowTask,
  onEscape,
  channel = null,
}: ReadyProps) {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const send = useSend(target);
  const startEditing = useEditingStore((state) => state.startEditing);
  const taskAllowed = allowTask && "channel" in target;
  const storedMode = useDraftsStore((state) => state.drafts[draftKey]?.mode ?? "message");
  const mode: ComposerMode = taskAllowed ? storedMode : "message";
  const toolbarOpen = useDraftsStore((state) => state.drafts[draftKey]?.toolbarOpen ?? false);
  const draftLength = useDraftsStore((state) => state.drafts[draftKey]?.markdown.length ?? 0);
  const restoredCount = useDraftsStore((state) => state.restored[draftKey] ?? 0);
  const syncedCount = useDraftsStore((state) => state.synced[draftKey] ?? 0);
  const [initial] = useState(() => drafts.get(draftKey));
  const [trigger] = useState(createTriggerStore);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const [modeOpen, setModeOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const scope: MentionScope | null = channel ? { board: target.board, channel } : null;
  const shownPlaceholder = mode === "task" ? TASK_PLACEHOLDER : placeholder;
  const banners = useComposerBanners({ target, draftKey, mode });

  // Saves the draft 300ms after typing stops; leaving the channel saves at once.
  const saveDraft = useDebouncer(
    (editor: Editor, doc: PMNode) => drafts.saveText(draftKey, serializeDoc(editor, doc)),
    { wait: 300, onUnmount: (debouncer) => debouncer.flush() },
  );

  const submit = useStableCallback((editor: Editor): boolean => {
    saveDraft.flush();
    const text = getComposerMarkdown(editor);
    if (text.trim() === "" || isTooLong(text.length)) return true;
    const current = drafts.get(draftKey);
    // Text put back from a refused send keeps that send's key until it is changed (saveText
    // drops the key on any change), so sending it again can only post it once.
    const idempotencyKey = current.idempotencyKey ?? newKey();
    loadMarkdown(editor, "");
    drafts.clearText(draftKey);
    dismissMentionWarnings(draftKey);
    send({ text, mode: taskAllowed ? current.mode : "message", idempotencyKey });
    return true;
  });

  /** Opens message `id` for editing; goes to it when no row on screen draws the editor. */
  const editMessage = useStableCallback((id: string) => {
    startEditing(id);
    // Rows draw the editor on their next render: look two frames later. A row that is on
    // screen but still loading the editor counts as shown.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (useEditingStore.getState().editingId !== id || isEditorShown(id)) return;
        if (document.querySelector(`[data-row-id="${CSS.escape(id)}"]`)) return;
        void navigate({ to: ".", search: revealSearch(target, id) });
      }),
    );
  });

  const editLast = useStableCallback((): boolean => {
    const id = newerId(lastOwnMessageInCache(queryClient, target, me.actor), lastSentId(draftKey));
    if (id) {
      editMessage(id);
      return true;
    }
    fetchLastOwnMessage(queryClient, target, me.actor).then(
      (found) => {
        if (found) editMessage(found);
      },
      () => {},
    );
    return true;
  });

  // Esc goes to the composer's own menus and popups first, then to the page.
  const escape = useStableCallback((editor: Editor): boolean => {
    if (trigger.get() !== null || linkDraft !== null || modeOpen || emojiOpen) return false;
    return onEscape?.({ empty: editor.isEmpty }) === true;
  });

  const openLink = useStableCallback((editor: Editor): boolean => {
    setLinkDraft(linkDraftAt(editor));
    return true;
  });
  const onChange = useStableCallback((editor: Editor) => {
    saveDraft.maybeExecute(editor, editor.state.doc);
  });
  // Read from the store, so a mode change shows its placeholder before React re-renders.
  const getPlaceholder = useStableCallback(() =>
    taskAllowed && drafts.get(draftKey).mode === "task" ? TASK_PLACEHOLDER : placeholder,
  );

  const editor = useComposerEditor({
    initialMarkdown: initial.markdown,
    placeholder: getPlaceholder,
    ariaLabel: placeholder,
    autoFocus,
    className: EDITOR_HEIGHT,
    trigger,
    keys: { submit, editLast, cancel: escape },
    onLink: openLink,
    onChange,
    onFocus: noteComposerFocus,
  });
  const isEmpty = useEditorState({ editor, selector: ({ editor: e }) => e?.isEmpty ?? true });

  // Typing or pasting with nothing focused comes here; Edit on a failed send focuses it. A send
  // that fails saves the draft first, so it sees text typed in the last 300ms.
  const flushDraft = useStableCallback(() => saveDraft.flush());
  useEffect(() => {
    if (!editor) return;
    return registerComposer(editor, draftKey, flushDraft);
  }, [editor, draftKey, flushDraft]);

  // Text put back from outside (a refused send into an empty box, Edit on a failed send)
  // replaces what the editor shows. The cursor moves to the end only if you are typing here.
  const seenRestore = useRef(restoredCount);
  useEffect(() => {
    if (!editor || seenRestore.current === restoredCount) return;
    seenRestore.current = restoredCount;
    loadMarkdown(editor, drafts.get(draftKey).markdown);
    if (editor.isFocused) editor.commands.focus("end");
  }, [editor, draftKey, restoredCount]);

  // Another tab changed this draft: show it here too, unless you are typing in this tab.
  const seenSync = useRef(syncedCount);
  useEffect(() => {
    if (!editor || seenSync.current === syncedCount) return;
    seenSync.current = syncedCount;
    if (document.hasFocus() && editor.isFocused) return;
    const markdown = drafts.get(draftKey).markdown;
    if (markdown !== getComposerMarkdown(editor)) loadMarkdown(editor, markdown);
  }, [editor, draftKey, syncedCount]);

  // A reload within 300ms of typing would lose the last keystrokes.
  useEffect(() => {
    const flush = () => saveDraft.flush();
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [saveDraft]);

  const insertMentionTrigger = () => {
    if (!editor) return;
    const { $from } = editor.state.selection;
    const before = $from.parent.textBetween(
      Math.max(0, $from.parentOffset - 1),
      $from.parentOffset,
      undefined,
      "\ufffc",
    );
    editor
      .chain()
      .focus()
      .insertContent(before === "" || /\s/.test(before) ? "@" : " @")
      .run();
  };

  const insertEmoji = (glyph: string) => {
    if (!editor) return;
    editor.chain().focus().insertContent(glyph).run();
    // The picker hands focus back to its button as it closes; take it back after that.
    window.setTimeout(() => editor.commands.focus(), 0);
  };

  const tooLong = isTooLong(draftLength);

  return (
    <ComposerCard
      banners={banners}
      body={
        <>
          <SuggestionMenu anchor={anchor} editor={editor} scope={scope} trigger={trigger} />
          {editor ? (
            <ComposerEditorContent editor={editor} />
          ) : (
            <PlaceholderBody text={shownPlaceholder} />
          )}
        </>
      }
      bodyRef={setAnchor}
      footerEnd={
        <>
          <LengthCounter length={draftLength} />
          <SendButton disabled={isEmpty || tooLong} mode={mode} />
        </>
      }
      footerStart={
        <>
          <SharedTooltipTrigger
            label="Formatting"
            render={
              <ComposerControl
                aria-label="Formatting"
                aria-pressed={toolbarOpen}
                onClick={() => drafts.setToolbarOpen(draftKey, !toolbarOpen)}
                size="sm"
              />
            }
          >
            <TypeIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label="Mention someone"
            render={
              <ComposerControl
                aria-label="Mention someone"
                disabled={!editor}
                onClick={insertMentionTrigger}
                size="sm"
              />
            }
          >
            <AtSignIcon />
          </SharedTooltipTrigger>
          <EmojiPicker
            onOpenChange={setEmojiOpen}
            onPick={insertEmoji}
            trigger={
              <ComposerControl aria-label="Add emoji" disabled={!editor} size="sm">
                <SmileIcon />
              </ComposerControl>
            }
          />
          {taskAllowed ? (
            <ModeSelect
              mode={mode}
              onOpenChange={setModeOpen}
              onChange={(next) => {
                drafts.setMode(draftKey, next);
                // The placeholder only repaints on a transaction.
                if (editor) refreshPlaceholder(editor);
              }}
            />
          ) : null}
        </>
      }
      onSubmit={() => {
        if (editor) submit(editor);
      }}
      toolbar={
        toolbarOpen ? (
          <FormattingToolbar
            editor={editor}
            onLink={() => {
              if (editor) openLink(editor);
            }}
          />
        ) : null
      }
      validation={lengthError(draftLength)}
    >
      <LinkPopover
        anchor={anchor}
        draft={linkDraft}
        editor={editor}
        onClose={() => {
          setLinkDraft(null);
          editor?.commands.focus();
        }}
      />
    </ComposerCard>
  );
}

/** Drafts load from localStorage after hydration; until then the card shows its placeholder. */
function ReadyComposer(props: ReadyProps) {
  const hydrated = useDraftsHydrated();
  return hydrated ? (
    <LiveComposer {...props} />
  ) : (
    <ComposerPlaceholder placeholder={props.placeholder} />
  );
}

function ChannelComposer(props: ReadyProps & { board: string; channel: string }) {
  const { data } = useQuery(q.channelInfo(props.board, props.channel));
  if (data && !data.rights.post) {
    return <ReadOnlyComposer text={`You can read #${props.channel} but not post here.`} />;
  }
  return <ReadyComposer {...props} />;
}

function ThreadComposer(props: ReadyProps & { board: string; root: string | number }) {
  const { data } = useQuery(q.thread(props.board, props.root));
  if (data && !data.rights.post) {
    return <ReadOnlyComposer text="You can read this thread but not reply here." />;
  }
  return <ReadyComposer {...props} channel={data?.root.channel ?? null} />;
}

/**
 * The composer for a channel (new threads, or tasks with `allowTask`) or a thread (replies).
 * It remounts per target, so a draft never follows you to another channel.
 */
export function Composer({
  target,
  placeholder,
  autoFocus = false,
  allowTask = false,
  onEscape,
}: ComposerProps) {
  const draftKey = draftKeyFor(target);
  const props: ReadyProps = {
    target,
    draftKey,
    placeholder,
    autoFocus,
    allowTask,
    onEscape,
    channel: "channel" in target ? target.channel : null,
  };
  return "root" in target ? (
    <ThreadComposer key={draftKey} {...props} board={target.board} root={target.root} />
  ) : (
    <ChannelComposer key={draftKey} {...props} board={target.board} channel={target.channel} />
  );
}
