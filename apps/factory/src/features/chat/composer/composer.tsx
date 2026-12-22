// The composer: a Tiptap editor in the composer card. Enter sends at once (the message shows
// dimmed until the server has it); drafts are kept per thread or task. Sent while files upload,
// or behind an earlier such send, a message becomes a waiting send (features/files/
// waiting-sends.ts): the box empties at once and the message posts when its files finish.
// After t3code@cba2f06 apps/web/src/components/chat/ChatComposer.tsx (the form, banner dock and
// footer), apps/web/src/components/ChatView.tsx (the surface around it), and
// apps/web/src/components/ui/shared-tooltip.tsx (the emoji trigger).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { ComposerBanner } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBanner";
import {
  ComposerBannerStack,
  type ComposerBannerStackItem,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBannerStack";
import {
  ComposerControl,
  ComposerControlIcon,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerControl";
import { ComposerPromptLengthValidation } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerPromptLengthValidation";
import {
  composerMainSurfaceClassName,
  ComposerSurface,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerSurface";
import {
  ReadOnlyComposerBar,
  ReadOnlyComposerLead,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ReadOnlyComposerBar";
import {
  SharedTooltipTrigger,
  useSharedTooltip,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useDebouncer } from "@tanstack/react-pacer";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "~/lib/router";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { ALargeSmall, AtSignIcon, LockIcon, SmileIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { EmojiPicker } from "~/components/emoji-picker";
import { q, useMe } from "~/data/queries";
import { AttachButton } from "~/features/files/attach-button";
import { AttachmentTray } from "~/features/files/attachment-tray";
import { useComposerFiles } from "~/features/files/composer-files";
import type { Picked } from "~/features/files/intake";
import { failedUploadText, sendRule, uploads } from "~/features/files/upload-store";
import { waitingSends } from "~/features/files/waiting-sends";
import { newKey, titleOf } from "~/lib/board";
import { taskSearch, threadSearch } from "~/lib/navigation";

import { useComposerBanners } from "./banners";
import { keepDraftFiles } from "./draft-files";
import {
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
  serializeDoc,
  useComposerEditor,
  useEditorIsEmpty,
} from "./editor";
import {
  holdTyping,
  holdTypingFor,
  isEditorShown,
  releaseHeldTyping,
  useEditingStore,
} from "./editing-store";
import { noteComposerFocus, registerComposer } from "./focus-registry";
import { FormattingToolbar } from "./formatting-toolbar";
import { fetchLastOwnMessage, lastOwnMessageInCache } from "./last-message";
import { isTooLong, LengthCounter, lengthError } from "./length-counter";
import { type LinkDraft, linkDraftAt, LinkPopover } from "./link-popover";
import { dismissMentionWarnings, lastSentId, pruneSends, useSend } from "./send";
import { SendButton } from "./send-button";
import { type MentionScope, resolveMentionScope, SuggestionMenu } from "./suggestion-menu";
import { createTriggerStore } from "./use-trigger-state";

export interface ComposerProps {
  target: Extract<ComposerTarget, { root: string | number }>;
  /** The reply field's placeholder. */
  placeholder: string;
  /** Focus on mount (not on touch screens, where it would open the keyboard). */
  autoFocus?: boolean;
  /**
   * Esc in the composer when none of its own menus or popups is open. `empty`: the box holds
   * no text. Return true when the key was used (marking the channel read, closing the thread);
   * it then does nothing else.
   */
  onEscape?: (state: { empty: boolean }) => boolean;
  /** Who the @ menu puts first, when not the root's channel (a direct message's members). */
  mentionScope?: MentionScope;
  /** Called once a message leaves the box (sent, or waiting for its files). */
  onSent?: () => void;
}

const EDITOR_HEIGHT = "max-h-[max(36px,calc(40vh-4rem))] min-h-7 text-sm leading-5";
const ADD_EMOJI_TIP = { render: () => "Add emoji", contentKey: "add-emoji" } as const;
/** Typing @ does the same as the button; the tooltip teaches it. A constant, so the open tooltip is stable. */
const MENTION_TIP = (
  <span className="flex items-center gap-2">
    Mention someone
    <Kbd>@</Kbd>
  </span>
);

// Finished files go into the saved drafts from the tab's upload queue, open box or not.
if (typeof window !== "undefined") keepDraftFiles(uploads);

/**
 * The composer card: banners, optional formatting row, the upload tray, the editor and the
 * footer.
 */
export function ComposerCard({
  banners,
  toolbar,
  attachments,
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
  /** The upload tray, above the text. */
  attachments?: ReactNode;
  body: ReactNode;
  bodyRef?: (element: HTMLDivElement | null) => void;
  validation?: string | null;
  footerStart?: ReactNode;
  footerEnd: ReactNode;
  onSubmit?: () => void;
  children?: ReactNode;
}) {
  return (
    <ComposerSurface.Shell className="group/composer">
      {/* After t3code@cba2f06 apps/web/src/components/chat/ComposerSurface.tsx */}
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
                {attachments ? <div className="min-w-0 px-4 pt-3">{attachments}</div> : null}
                <div
                  className={cn("relative px-4 pb-2", attachments ? "pt-1" : "pt-3")}
                  data-chat-composer-body="true"
                  ref={bodyRef}
                >
                  {body}
                </div>
                <ComposerPromptLengthValidation message={validation ?? null} />
                <div
                  className="relative flex min-w-0 flex-wrap items-center gap-1 overflow-visible px-2 pb-2"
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

/** Before the editor mounts, show a placeholder the same size as the input. */
function PlaceholderBody({ text }: { text: string }) {
  return (
    <div aria-hidden="true" className={cn(EDITOR_CLASS, EDITOR_HEIGHT, "text-placeholder")}>
      {text}
    </div>
  );
}

const NO_BANNERS: ComposerBannerStackItem[] = [];

function ComposerPlaceholder({ placeholder, reply }: { placeholder: string; reply: boolean }) {
  return (
    <ComposerCard
      banners={NO_BANNERS}
      body={<PlaceholderBody text={placeholder} />}
      footerEnd={<SendButton disabled reply={reply} />}
    />
  );
}

/** A locked bar in the composer's place, with why you can't write here. */
export function ReadOnlyComposer({ text }: { text: string }) {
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
  target: Extract<ComposerTarget, { root: string | number }>;
  draftKey: string;
  placeholder: string;
  autoFocus: boolean;
  onEscape?: ((state: { empty: boolean }) => boolean) | undefined;
  /** The root's channel, or null for a task. */
  channel?: string | null;
  /** The thread's or task's title, for its waiting sends. */
  title?: string;
  /** The root is a task. */
  task?: boolean;
  /** Overrides the @ menu's scope, which is otherwise the root's channel. */
  mentionScope?: MentionScope | undefined;
  onSent?: (() => void) | undefined;
}

/** The newer of two message ids (message numbers grow). */
function newerId(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return a ?? b;
  return Number(b) > Number(a) ? b : a;
}

/**
 * Puts text held for an edit that never took it back into message box `box`. It takes focus back
 * only when nothing else has it, so an edit box that opens late keeps its focus.
 */
function giveBackTo(box: Editor) {
  return (text: string) => {
    if (box.isDestroyed) return;
    const active = document.activeElement;
    const elsewhere =
      active instanceof HTMLElement && active !== document.body && !box.view.dom.contains(active);
    const chain = box.chain();
    if (!elsewhere) chain.focus("end");
    chain.insertContent({ type: "text", text }).run();
  };
}

function LiveComposer({
  target,
  draftKey,
  placeholder,
  autoFocus,
  onEscape,
  channel = null,
  title = "a thread",
  task = false,
  mentionScope,
  onSent,
}: ReadyProps) {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const send = useSend(target);
  const startEditing = useEditingStore((state) => state.startEditing);
  const toolbarOpen = useDraftsStore((state) => state.drafts[draftKey]?.toolbarOpen ?? false);
  const draftLength = useDraftsStore((state) => state.drafts[draftKey]?.markdown.length ?? 0);
  const restoredCount = useDraftsStore((state) => state.restored[draftKey] ?? 0);
  const syncedCount = useDraftsStore((state) => state.synced[draftKey] ?? 0);
  const [initial] = useState(() => drafts.get(draftKey));
  const [trigger] = useState(createTriggerStore);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const scope = resolveMentionScope(mentionScope, target.board, channel);
  const files = useComposerFiles(draftKey, target.board);
  const sendBanners = useComposerBanners({ draftKey });
  const banners = files.notice ? [files.notice, ...sendBanners] : sendBanners;

  // Saves the draft 300ms after typing stops; leaving the channel saves at once.
  const saveDraft = useDebouncer(
    (editor: Editor, doc: PMNode) => drafts.saveText(draftKey, serializeDoc(editor, doc)),
    { wait: 300, onUnmount: (debouncer) => debouncer.flush() },
  );

  const submit = useStableCallback((editor: Editor): boolean => {
    saveDraft.flush();
    const text = getComposerMarkdown(editor);
    const rule = sendRule({
      hasText: text.trim() !== "",
      tooLong: isTooLong(text.length),
      items: uploads.list(draftKey),
    });
    if (!rule.enabled) return true;
    const current = drafts.get(draftKey);
    // Files still upload, or an earlier send from this box waits for its own: this one waits
    // too, in the thread, and the box is free at once.
    const waits = rule.waits || waitingSends.busy(draftKey);
    // Text put back from a refused send keeps that send's key until it is changed (saveText
    // drops the key on any change), so sending it again can only post it once. A waiting send
    // gets a fresh key: it carries files the refused send did not, and a post with the old key
    // and other files would be refused as a different request. The refused send's row goes, as
    // it does when its text is sent again.
    const refusedKey = current.idempotencyKey;
    const idempotencyKey = waits ? newKey() : (refusedKey ?? newKey());
    if (waits && refusedKey !== null) pruneSends(queryClient, target, refusedKey);
    const attachments = waits ? [] : uploads.take(draftKey).map((item) => item.fileId!);
    if (waits) {
      waitingSends.add({
        key: idempotencyKey,
        composer: draftKey,
        target: { board: target.board, channel, root: String(target.root), task },
        title,
        text,
      });
    }
    loadMarkdown(editor, "");
    drafts.clearText(draftKey);
    dismissMentionWarnings(draftKey);
    if (!waits) void send({ text, idempotencyKey, attachments });
    onSent?.();
    return true;
  });

  const takeFiles = useStableCallback((picked: Picked): boolean => {
    if (!files.enabled) return false;
    files.attach(picked, { pasted: true });
    return true;
  });
  const openPicker = useStableCallback((): boolean => {
    if (!files.enabled) return false;
    files.openPicker();
    return true;
  });

  /** Opens message `id` for editing; goes to it when no row on screen draws the editor. */
  const editMessage = useStableCallback((id: string, box: Editor) => {
    // Letters typed before the editor takes focus edit the message; none are lost to this box.
    if (!holdTypingFor(id) && !isEditorShown(id)) holdTyping(id, giveBackTo(box));
    startEditing(id);
    // Rows draw the editor on their next render: look two frames later. A row that is on
    // screen but still loading the editor counts as shown.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (useEditingStore.getState().editingId !== id || isEditorShown(id)) return;
        if (document.querySelector(`[data-row-id="${CSS.escape(id)}"]`)) return;
        void navigate({
          to: ".",
          search: (channel === null ? taskSearch : threadSearch)(target.root, id),
        });
      }),
    );
  });

  const editLast = useStableCallback((box: Editor): boolean => {
    const id = newerId(lastOwnMessageInCache(queryClient, target, me.actor), lastSentId(draftKey));
    if (id) {
      editMessage(id, box);
      return true;
    }
    // Typing waits from now, while the last message is looked for, not only once it is found.
    holdTyping(null, giveBackTo(box));
    fetchLastOwnMessage(queryClient, target, me.actor).then(
      (found) => {
        if (found) editMessage(found, box);
        else releaseHeldTyping();
      },
      () => releaseHeldTyping(),
    );
    return true;
  });

  // Esc goes to the composer's own menus and popups first, then to the page.
  const escape = useStableCallback((editor: Editor): boolean => {
    if (trigger.get() !== null || linkDraft !== null || emojiOpen) return false;
    return onEscape?.({ empty: editor.isEmpty }) === true;
  });

  const openLink = useStableCallback((editor: Editor): boolean => {
    setLinkDraft(linkDraftAt(editor));
    return true;
  });
  const onChange = useStableCallback((editor: Editor) => {
    saveDraft.maybeExecute(editor, editor.state.doc);
  });
  const getPlaceholder = useStableCallback(() => placeholder);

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
    onFiles: takeFiles,
    onAttach: openPicker,
    messageBox: true,
  });
  const isEmpty = useEditorIsEmpty(editor);
  const pickerTip = useSharedTooltip(ADD_EMOJI_TIP, !!editor);

  // Typing or pasting with nothing focused comes here; Edit on a failed send focuses it. A send
  // that fails saves the draft first, so it sees text typed in the last 300ms.
  const flushDraft = useStableCallback(() => saveDraft.flush());
  useEffect(() => {
    if (!editor) return;
    return registerComposer(editor, draftKey, flushDraft, takeFiles);
  }, [editor, draftKey, flushDraft, takeFiles]);

  // After a reload, the draft's finished files come back as ready chips. The queue outlives the
  // panel, so a composer that opens again finds its chips there.
  useEffect(() => {
    if (uploads.list(draftKey).length > 0) return;
    const saved = drafts.get(draftKey).attachments;
    if (saved.length > 0) uploads.restore(draftKey, target.board, saved);
  }, [draftKey, target.board]);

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
  const rule = sendRule({ hasText: !isEmpty, tooLong, items: files.items });

  return (
    <ComposerCard
      attachments={files.items.length > 0 ? <AttachmentTray composer={draftKey} /> : null}
      banners={banners}
      body={
        <>
          <SuggestionMenu anchor={anchor} editor={editor} scope={scope} trigger={trigger} />
          {editor ? (
            <ComposerEditorContent editor={editor} />
          ) : (
            <PlaceholderBody text={placeholder} />
          )}
        </>
      }
      bodyRef={setAnchor}
      footerEnd={
        <>
          <LengthCounter length={draftLength} />
          <SendButton disabled={!rule.enabled} reply={"root" in target} />
        </>
      }
      footerStart={
        <>
          {files.enabled ? <AttachButton disabled={!editor} onOpen={files.openPicker} /> : null}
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
            <ComposerControlIcon icon={ALargeSmall} />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={MENTION_TIP}
            render={
              <ComposerControl
                aria-label="Mention someone"
                disabled={!editor}
                onClick={insertMentionTrigger}
                size="sm"
              />
            }
          >
            <ComposerControlIcon icon={AtSignIcon} />
          </SharedTooltipTrigger>
          <EmojiPicker
            onOpenChange={setEmojiOpen}
            onPick={insertEmoji}
            trigger={
              <ComposerControl
                {...(pickerTip ?? {})}
                aria-label="Add emoji"
                disabled={!editor}
                size="sm"
              >
                <ComposerControlIcon icon={SmileIcon} />
              </ComposerControl>
            }
          />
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
      validation={
        lengthError(draftLength) ??
        (files.summary.failed.length > 0 ? failedUploadText(files.summary.failed) : null)
      }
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
      {files.pickerInput}
    </ComposerCard>
  );
}

/** The card shows its placeholder until drafts load from localStorage. */
function ReadyComposer(props: ReadyProps) {
  const hydrated = useDraftsHydrated();
  return hydrated ? (
    <LiveComposer {...props} />
  ) : (
    <ComposerPlaceholder placeholder={props.placeholder} reply={"root" in props.target} />
  );
}

function ThreadComposer(props: ReadyProps & { board: string; root: string | number }) {
  const { data } = useQuery(q.thread(props.board, props.root));
  if (data && !data.rights.post) {
    return <ReadOnlyComposer text="You can read this thread but not reply here." />;
  }
  const root = data?.root;
  const task = root?.task !== undefined;
  const title = root
    ? root.title?.trim() || titleOf(root.text) || (task ? `Task #${root.id}` : "Untitled thread")
    : undefined;
  return (
    <ReadyComposer
      {...props}
      channel={root?.channel ?? null}
      task={task}
      {...(title !== undefined ? { title } : {})}
    />
  );
}

/**
 * Reply composer for a thread or task. Remounts per root to keep its draft separate.
 */
export function Composer({
  target,
  placeholder,
  autoFocus = false,
  onEscape,
  mentionScope,
  onSent,
}: ComposerProps) {
  const draftKey = draftKeyFor(target);
  const props: ReadyProps = {
    target,
    draftKey,
    placeholder,
    autoFocus,
    onEscape,
    channel: null,
    mentionScope,
    onSent,
  };
  return <ThreadComposer key={draftKey} {...props} board={target.board} root={target.root} />;
}
