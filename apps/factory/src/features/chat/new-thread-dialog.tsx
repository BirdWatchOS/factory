// A titled first post, using the thread composer's card, Markdown editor and controls.
// After t3code@cba2f06 apps/web/src/components/chat/ChatComposer.tsx (the composer card and its footer controls)
// After t3code@cba2f06 apps/web/src/components/CustomSnoozeDialog.tsx (visible field labels)
// and apps/web/src/components/ProjectScriptsControl.tsx (focusable aria-disabled actions).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { ComposerBannerStackItem } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBannerStack";
import {
  ComposerControl,
  ComposerControlIcon,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerControl";
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Kbd, KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/select";
import {
  SharedTooltipTrigger,
  useSharedTooltip,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useNavigate } from "~/lib/router";
import { useQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import { ALargeSmall, AtSignIcon, CircleAlertIcon, SmileIcon } from "lucide-react";
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { EmojiPicker } from "~/components/emoji-picker";
import { q } from "~/data/queries";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { channelPostGate } from "~/features/channels/post-gate";
import { channelQueries } from "~/features/channels/queries";
import { ComposerCard } from "~/features/chat/composer";
import {
  ComposerEditorContent,
  EDITOR_CLASS,
  getComposerMarkdown,
  useComposerEditor,
} from "~/features/chat/composer/editor";
import { FormattingToolbar } from "~/features/chat/composer/formatting-toolbar";
import { isTooLong, LengthCounter, lengthError } from "~/features/chat/composer/length-counter";
import { type LinkDraft, linkDraftAt, LinkPopover } from "~/features/chat/composer/link-popover";
import { SuggestionMenu } from "~/features/chat/composer/suggestion-menu";
import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";
import { useActorNames } from "~/features/chat/queries";
import { AttachButton } from "~/features/files/attach-button";
import { AttachmentTray } from "~/features/files/attachment-tray";
import { useComposerFiles } from "~/features/files/composer-files";
import { useFileDrop } from "~/features/files/drop-target";
import { type Picked, takePastedFiles } from "~/features/files/intake";
import {
  failedUploadText,
  inFlight,
  readyFileOf,
  type Settled,
  uploadingLabel,
  uploads,
} from "~/features/files/upload-store";
import { newKey } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { oneLineTitle } from "~/lib/title";
import { keyLabel, useIsMac } from "~/shell/shortcuts";

import { titleCounterVisible } from "./timeline/topic-card-model";
import { useNewThread } from "./mutations";

interface Draft {
  title: string;
  body: string;
  idempotencyKey?: string;
}
const EMPTY: Draft = { title: "", body: "" };
// Per board/channel, in this browser tab only. Closing by any means keeps the draft.
const keptDrafts = new Map<string, Draft>();
const draftKey = (board: string, channel: string) => JSON.stringify([board, channel]);

/**
 * The upload tray of the New thread dialog opened from a channel. Its files live in the tab's
 * upload queue, so they stay with the dialog's draft while the tab lives; a drop on the channel's
 * timeline puts files here and opens the dialog.
 */
export function newThreadUploads(board: string, channel: string): string {
  return `new-thread:${draftKey(board, channel)}`;
}
const PLACEHOLDER = "Write the first post";
const EDITOR_HEIGHT = "min-h-30 max-h-[50vh] text-sm leading-5";
const NO_BANNERS: ComposerBannerStackItem[] = [];
const ADD_EMOJI_TIP = { render: () => "Add emoji", contentKey: "add-emoji" } as const;
const MENTION_TIP = (
  <span className="flex items-center gap-2">
    Mention someone
    <Kbd>@</Kbd>
  </span>
);

interface NewThreadDialogProps {
  board: string;
  channel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus?: RefObject<HTMLElement | null>;
}

export function NewThreadDialog(props: NewThreadDialogProps) {
  return <ChannelNewThreadDialog key={draftKey(props.board, props.channel)} {...props} />;
}

function ChannelNewThreadDialog({
  board,
  channel,
  open,
  onOpenChange,
  finalFocus,
}: NewThreadDialogProps) {
  const key = draftKey(board, channel);
  // The destination is independent of the origin's draft key: choosing a channel never remounts
  // the editor or switches to another draft.
  const [destination, setDestination] = useState(channel);
  const [draft, setDraft] = useState<Draft>(() => keptDrafts.get(key) ?? EMPTY);
  const [version, setVersion] = useState(0);
  const mounted = useRef(false);
  const create = useNewThread();
  const names = useActorNames();
  const navigate = useNavigate();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const update = (patch: Partial<Draft>) =>
    setDraft((current) => {
      const next = { ...current, ...patch, idempotencyKey: undefined };
      keptDrafts.set(key, next);
      return next;
    });
  const tray = newThreadUploads(board, channel);
  const post = (sent: Draft) => {
    const idempotencyKey = sent.idempotencyKey ?? newKey();
    const files = uploads.take(tray);
    const attachments = files.map((item) => item.fileId!);
    const request = create.mutateAsync({
      board,
      channel: destination,
      title: sent.title.trim(),
      text: sent.body.trim(),
      idempotencyKey,
      ...(attachments.length > 0 ? { attachments } : {}),
    });
    setDraft(EMPTY);
    keptDrafts.delete(key);
    onOpenChange(false);
    request
      .then((result) => {
        if (mounted.current) {
          void navigate({
            to: "/board/$board/c/$",
            params: { board, _splat: destination },
            search: threadSearch(result.message.id),
          });
        }
        if (result.notInChannel?.length) {
          toastManager.add({
            type: "info",
            title: "Some people weren't notified",
            description: `${result.notInChannel.map((actor) => authorDisplay(actor, names).name).join(", ")}. Only members of #${destination} are notified.`,
          });
        }
      })
      .catch(() => {
        // A newer, unsent draft wins. The mutation's toast still reports that this send failed.
        const newer = keptDrafts.get(key);
        if (newer && (newer.title.trim() || newer.body.trim() || uploads.list(tray).length > 0))
          return;
        uploads.restore(tray, board, files.map(readyFileOf));
        // Restore this exact send, including its key, so retrying an uncertain request cannot
        // create the thread twice.
        const failed = { ...sent, idempotencyKey };
        keptDrafts.set(key, failed);
        if (mounted.current) {
          setDestination(destination);
          setDraft(failed);
          setVersion((n) => n + 1);
          onOpenChange(true);
        }
      });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <NewThreadForm
          key={version}
          board={board}
          channel={destination}
          setDestination={(path) => {
            setDestination(path);
            update({});
          }}
          finalFocus={finalFocus}
          draft={draft}
          update={update}
          post={post}
          close={() => onOpenChange(false)}
          tray={tray}
        />
      ) : null}
    </Dialog>
  );
}

function NewThreadForm({
  board,
  channel,
  setDestination,
  finalFocus,
  draft,
  update,
  post,
  close,
  tray,
}: {
  board: string;
  channel: string;
  setDestination: (path: string) => void;
  finalFocus?: RefObject<HTMLElement | null>;
  draft: Draft;
  update: (patch: Partial<Draft>) => void;
  post: (draft: Draft) => void;
  close: () => void;
  /** The upload tray's key (newThreadUploads). */
  tray: string;
}) {
  const id = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  const escapeFromMenu = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [toolbar, setToolbar] = useState(false);
  const [trigger] = useState(createTriggerStore);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [link, setLink] = useState<LinkDraft | null>(null);
  const channels = useQuery(channelQueries.browse(board));
  const destinationInfo = useQuery(q.channelInfo(board, channel));
  const { mustJoin, canPost } = channelPostGate(destinationInfo.data);
  const accessError = destinationInfo.isError
    ? `Couldn't check posting access to #${channel}.`
    : destinationInfo.data === undefined
      ? null
      : mustJoin
        ? `Join #${channel} to post there.`
        : !canPost
          ? `You can't post in #${channel}.`
          : null;
  const displayedError = accessError ?? error;
  const mac = useIsMac();
  const files = useComposerFiles(tray, board);
  /** Post was pressed while files upload: it posts when they finish. */
  const [waiting, setWaiting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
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
  const drop = useFileDrop({
    label: "Drop files to attach",
    enabled: files.enabled,
    onFiles: (picked) => files.attach(picked),
  });
  const onChange = useStableCallback((editor: Editor) => {
    update({ body: getComposerMarkdown(editor) });
    setError(null);
  });
  const onLink = useStableCallback((editor: Editor) => {
    setLink(linkDraftAt(editor));
    return true;
  });
  const onCreate = useStableCallback((editor: Editor) => {
    editor.view.dom.setAttribute("aria-labelledby", `${id}-message-label`);
    markRequired(editor.view.dom, files.enabled);
  });
  const editor = useComposerEditor({
    initialMarkdown: draft.body,
    placeholder: () => PLACEHOLDER,
    ariaLabel: "Message",
    autoFocus: false,
    className: EDITOR_HEIGHT,
    trigger,
    keys: { submit: () => false, cancel: () => false },
    onChange,
    onLink,
    onCreate,
    onFiles: takeFiles,
    onAttach: openPicker,
  });
  useEffect(() => {
    if (editor?.isInitialized && !editor.isDestroyed) markRequired(editor.view.dom, files.enabled);
  }, [editor, files.enabled]);
  const pickerTip = useSharedTooltip(ADD_EMOJI_TIP, !!editor);
  const hasFiles = files.items.length > 0;
  const ready =
    canPost &&
    !destinationInfo.isError &&
    Boolean(draft.title.trim() && (draft.body.trim() || hasFiles)) &&
    files.summary.failed.length === 0 &&
    !isTooLong(draft.body.length);
  const submit = useStableCallback(() => {
    if (submitted.current) return;
    const body = editor ? getComposerMarkdown(editor) : draft.body;
    const items = uploads.list(tray);
    // Every way out but waiting below ends a post that waited.
    setWaiting(false);
    if (!canPost || destinationInfo.isError) return;
    if (!draft.title.trim()) {
      setError("Give the thread a topic.");
      titleRef.current?.focus();
      return;
    }
    if (!body.trim() && items.length === 0) {
      setError("Write a message or attach a file.");
      editor?.commands.focus();
      return;
    }
    if (isTooLong(body.length)) {
      setError(null);
      editor?.commands.focus();
      return;
    }
    const failed = items.filter((item) => item.status === "failed");
    if (failed.length > 0) {
      setError(failedUploadText(failed));
      return;
    }
    if (items.some(inFlight)) {
      // Post waits in the dialog, which stays open and editable, and posts when they finish.
      setError(null);
      setWaiting(true);
      return;
    }
    submitted.current = true;
    post({ ...draft, body });
  });
  // A post that waits for its files goes when the last one finishes, if it still can (the
  // person may have canceled the only file of an empty post), or says which file failed.
  const settle = useStableCallback((result: Settled) => {
    setWaiting(false);
    const items = uploads.list(tray);
    if (result === "failed") {
      setError(failedUploadText(items.filter((item) => item.status === "failed")));
      return;
    }
    const body = editor ? getComposerMarkdown(editor) : draft.body;
    if (draft.title.trim() && (body.trim() || items.length > 0)) submit();
  });
  useEffect(() => {
    if (!waiting) return;
    return uploads.whenSettled(tray, settle);
  }, [waiting, tray, settle]);
  const uploading = files.summary.uploading;
  const cancel = () => {
    if (uploading > 0) setConfirmDiscard(true);
    else close();
  };
  // Caught on the way down, before the editor sees it: the editor's own Mod+Enter would add a
  // line break instead. Only guard Esc pressed in the editor while its @ or : menu is open.
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    escapeFromMenu.current =
      event.key === "Escape" &&
      trigger.get() !== null &&
      event.target instanceof Node &&
      !!editor?.view.dom.contains(event.target);
    if (
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229 &&
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      submit();
    }
  };
  // Esc pressed in the editor that closes the @ or : menu stops here, after the editor has
  // used it, so the dialog stays open.
  const keyUsed = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && escapeFromMenu.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const insertMention = () => {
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
  return (
    <DialogPopup className="max-w-2xl" initialFocus={titleRef} finalFocus={finalFocus}>
      <div
        className="contents"
        onKeyDown={keyUsed}
        onKeyDownCapture={keyDown}
        // Files pasted anywhere in the dialog (the topic field too) go to its tray; text still
        // pastes into the field.
        onPaste={(event) => {
          if (event.defaultPrevented || !files.enabled) return;
          const picked = takePastedFiles(event.clipboardData);
          if (!picked) return;
          event.preventDefault();
          files.attach(picked, { pasted: true });
        }}
        {...drop.dropProps}
      >
        {drop.overlay}
        <DialogHeader>
          <DialogTitle>New thread</DialogTitle>
          <DialogDescription className="sr-only">Post in #{channel}</DialogDescription>
          <div className="flex min-w-0 items-center gap-2">
            <Label htmlFor={`${id}-destination`}>Post in</Label>
            <Select
              value={channel}
              onValueChange={(value) => {
                if (value && value !== channel) {
                  setDestination(value);
                  setError(null);
                }
              }}
            >
              <SelectTrigger
                id={`${id}-destination`}
                size="compact"
                className="w-auto min-w-0 max-w-full"
              >
                <SelectValue>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <ChannelIcon
                      visibility={destinationInfo.data?.membership.visibility}
                      openTo={destinationInfo.data?.membership.openTo}
                    />
                    <span className="truncate">{channel}</span>
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {channels.data?.channels.map((option) => (
                  <SelectItem key={option.path} value={option.path}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ChannelIcon visibility={option.visibility} openTo={option.openTo} />
                      <span className="truncate">{option.path}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-title`}>Topic</Label>
              <Input
                id={`${id}-title`}
                autoFocus
                required
                maxLength={200}
                placeholder="What is this thread about?"
                ref={titleRef}
                value={draft.title}
                aria-describedby={
                  titleCounterVisible(draft.title.length) ? `${id}-count` : undefined
                }
                aria-invalid={error === "Give the thread a topic." || undefined}
                onChange={(event) => {
                  update({ title: oneLineTitle(event.target.value) });
                  setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.altKey &&
                    !event.metaKey &&
                    !event.ctrlKey
                  ) {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
              {titleCounterVisible(draft.title.length) ? (
                <span
                  id={`${id}-count`}
                  className={cn(
                    "self-end text-xs text-muted-foreground tabular-nums",
                    draft.title.length >= 200 && "text-warning-foreground",
                  )}
                >
                  {draft.title.length}/200
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-2">
              <Label id={`${id}-message-label`} onClick={() => editor?.commands.focus()}>
                Message
              </Label>
              {/* The @ and : menus open as a drawer over this field's top edge, as in the composer. */}
              <ComposerCard
                attachments={hasFiles ? <AttachmentTray composer={tray} /> : null}
                banners={files.notice ? [files.notice] : NO_BANNERS}
                body={
                  <>
                    <SuggestionMenu
                      anchor={anchor}
                      editor={editor}
                      scope={{ board, channel }}
                      trigger={trigger}
                    />
                    {editor ? (
                      <ComposerEditorContent editor={editor} />
                    ) : (
                      <div
                        aria-hidden="true"
                        className={cn(EDITOR_CLASS, EDITOR_HEIGHT, "text-placeholder")}
                      >
                        {PLACEHOLDER}
                      </div>
                    )}
                  </>
                }
                bodyRef={setAnchor}
                footerEnd={<LengthCounter length={draft.body.length} />}
                footerStart={
                  <>
                    {files.enabled ? (
                      <AttachButton disabled={!editor} onOpen={files.openPicker} />
                    ) : null}
                    <SharedTooltipTrigger
                      label="Formatting"
                      render={
                        <ComposerControl
                          aria-label="Formatting"
                          aria-pressed={toolbar}
                          size="sm"
                          onClick={() => setToolbar(!toolbar)}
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
                          size="sm"
                          disabled={!editor}
                          onClick={insertMention}
                        />
                      }
                    >
                      <ComposerControlIcon icon={AtSignIcon} />
                    </SharedTooltipTrigger>
                    <EmojiPicker
                      onPick={(glyph) => {
                        editor?.chain().focus().insertContent(glyph).run();
                        window.setTimeout(() => editor?.commands.focus(), 0);
                      }}
                      trigger={
                        <ComposerControl
                          {...(pickerTip ?? {})}
                          aria-label="Add emoji"
                          size="sm"
                          disabled={!editor}
                        >
                          <ComposerControlIcon icon={SmileIcon} />
                        </ComposerControl>
                      }
                    />
                  </>
                }
                onSubmit={() => submit()}
                toolbar={
                  toolbar ? (
                    <FormattingToolbar
                      editor={editor}
                      onLink={() => {
                        if (editor) onLink(editor);
                      }}
                    />
                  ) : null
                }
                validation={lengthError(draft.body.length)}
              >
                {files.pickerInput}
              </ComposerCard>
            </div>
            {displayedError ? (
              <Alert id={`${id}-error`} variant="error">
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription>{displayedError}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter className="shrink-0">
          <span className="hidden self-center text-xs text-muted-foreground sm:me-auto sm:inline-flex sm:items-center sm:gap-1">
            Markdown and @mentions ·
            <KbdGroup>
              <Kbd>{keyLabel("mod", mac)}</Kbd>
              <Kbd>↵</Kbd>
            </KbdGroup>
            to post
          </span>
          <Button type="button" variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button
            aria-busy={waiting || undefined}
            aria-disabled={!ready || waiting || undefined}
            aria-describedby={displayedError ? `${id}-error` : undefined}
            type="button"
            onClick={() => submit()}
            // T3's primary Button and its own aria-disabled look (D87); it stays focusable so
            // pressing it can say what is missing.
            variant="default"
          >
            {waiting && uploading > 0 ? (
              <>
                <Spinner className="size-4" />
                {uploadingLabel(uploading)}
              </>
            ) : (
              "Post thread"
            )}
          </Button>
        </DialogFooter>
      </div>
      <LinkPopover
        anchor={anchor}
        draft={link}
        editor={editor}
        onClose={() => {
          setLink(null);
          editor?.commands.focus();
        }}
      />
      <ConfirmDialog
        confirmLabel="Discard"
        description="The files still uploading are canceled. What you wrote stays as a draft."
        onConfirm={() => {
          for (const item of uploads.list(tray)) if (inFlight(item)) uploads.remove(item.localId);
          close();
        }}
        onOpenChange={setConfirmDiscard}
        open={confirmDiscard}
        title={`Discard ${uploading === 1 ? "1 upload" : `${uploading} uploads`}?`}
      />
    </DialogPopup>
  );
}

/** The message is required only where files can't be attached: a title and a file can post. */
function markRequired(dom: HTMLElement, filesEnabled: boolean): void {
  if (filesEnabled) dom.removeAttribute("aria-required");
  else dom.setAttribute("aria-required", "true");
}
