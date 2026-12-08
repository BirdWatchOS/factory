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
import {
  SharedTooltipTrigger,
  useSharedTooltip,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { ALargeSmall, AtSignIcon, CircleAlertIcon, SmileIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { EmojiPicker } from "~/components/emoji-picker";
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
}

export function NewThreadDialog(props: NewThreadDialogProps) {
  return <ChannelNewThreadDialog key={draftKey(props.board, props.channel)} {...props} />;
}

function ChannelNewThreadDialog({ board, channel, open, onOpenChange }: NewThreadDialogProps) {
  const key = draftKey(board, channel);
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
  const post = (sent: Draft) => {
    const idempotencyKey = sent.idempotencyKey ?? newKey();
    const request = create.mutateAsync({
      board,
      channel,
      title: sent.title.trim(),
      text: sent.body.trim(),
      idempotencyKey,
    });
    setDraft(EMPTY);
    keptDrafts.delete(key);
    onOpenChange(false);
    request
      .then((result) => {
        if (mounted.current) {
          void navigate({
            to: "/board/$board/c/$",
            params: { board, _splat: channel },
            search: threadSearch(result.message.id),
          });
        }
        if (result.notInChannel?.length) {
          toastManager.add({
            type: "info",
            title: "Some people weren't notified",
            description: `${result.notInChannel.map((actor) => authorDisplay(actor, names).name).join(", ")}. Only members of #${channel} are notified.`,
          });
        }
      })
      .catch(() => {
        // A newer, unsent draft wins. The mutation's toast still reports that this send failed.
        const newer = keptDrafts.get(key);
        if (newer && (newer.title.trim() || newer.body.trim())) return;
        // Restore this exact send, including its key, so retrying an uncertain request cannot
        // create the thread twice.
        const failed = { ...sent, idempotencyKey };
        keptDrafts.set(key, failed);
        if (mounted.current) {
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
          channel={channel}
          draft={draft}
          update={update}
          post={post}
          close={() => onOpenChange(false)}
        />
      ) : null}
    </Dialog>
  );
}

function NewThreadForm({
  board,
  channel,
  draft,
  update,
  post,
  close,
}: {
  board: string;
  channel: string;
  draft: Draft;
  update: (patch: Partial<Draft>) => void;
  post: (draft: Draft) => void;
  close: () => void;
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
  const mac = useIsMac();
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
  });
  const pickerTip = useSharedTooltip(ADD_EMOJI_TIP, !!editor);
  const ready = Boolean(draft.title.trim() && draft.body.trim()) && !isTooLong(draft.body.length);
  const submit = () => {
    if (submitted.current) return;
    const body = editor ? getComposerMarkdown(editor) : draft.body;
    if (!draft.title.trim()) {
      setError("Give the thread a topic.");
      titleRef.current?.focus();
      return;
    }
    if (!body.trim()) {
      setError("Write a message.");
      editor?.commands.focus();
      return;
    }
    if (isTooLong(body.length)) {
      setError(null);
      editor?.commands.focus();
      return;
    }
    submitted.current = true;
    post({ ...draft, body });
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
    <DialogPopup className="max-w-2xl" initialFocus={titleRef}>
      <div className="contents" onKeyDown={keyUsed} onKeyDownCapture={keyDown}>
        <DialogHeader>
          <DialogTitle>New thread</DialogTitle>
          <DialogDescription>in #{channel}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-4 space-y-0">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-title`}>Topic</Label>
            <Input
              id={`${id}-title`}
              autoFocus
              required
              maxLength={200}
              placeholder="What is this thread about?"
              ref={titleRef}
              value={draft.title}
              aria-describedby={titleCounterVisible(draft.title.length) ? `${id}-count` : undefined}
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
          <div className="flex flex-col gap-1.5">
            <Label id={`${id}-message-label`} onClick={() => editor?.commands.focus()}>
              Message
            </Label>
            {/* The @ and : menus open as a drawer over this field's top edge, as in the composer. */}
            <ComposerCard
              banners={NO_BANNERS}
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
            />
          </div>
          {error ? (
            <Alert id={`${id}-error`} variant="error">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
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
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            aria-disabled={!ready || undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            type="button"
            onClick={() => submit()}
            // T3's primary Button and its own aria-disabled look (D87); it stays focusable so
            // pressing it can say what is missing.
            variant="default"
          >
            Post thread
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
    </DialogPopup>
  );
}
