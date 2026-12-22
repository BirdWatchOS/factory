// Editing a message in place: the same editor as the composer, inside the message row.
// Enter saves, Escape cancels. The new text shows at once; if the server refuses, the editor
// opens again with your text and the reason. The message's files show as ready chips in the
// tray: X removes one (Save asks first, since a removed file is deleted for everyone), and the
// attach button, paste and drop add more. Save waits for uploads, like the dialogs.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useDebouncer } from "@tanstack/react-pacer";
import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { useBoardMutation } from "~/data/mutations";
import { editedMessage, patchMessageEverywhere } from "~/data/optimistic";
import { api } from "~/lib/api";
import { AttachButton } from "~/features/files/attach-button";
import { AttachmentTray } from "~/features/files/attachment-tray";
import { useComposerFiles } from "~/features/files/composer-files";
import { useFileDrop } from "~/features/files/drop-target";
import type { FileView } from "~/features/files/file-urls";
import { localFileView } from "~/features/files/local-previews";
import { filesChange, removeFilesQuestion } from "~/features/files/edit-files";
import type { Picked } from "~/features/files/intake";
import {
  failedUploadText,
  inFlight,
  type ReadyFile,
  readyFileOf,
  uploadingLabel,
  uploads,
} from "~/features/files/upload-store";
import { errorText, type MessageView } from "~/lib/board";

import { ComposerCard } from "./composer";
import {
  ComposerEditorContent,
  EDITOR_CLASS,
  getComposerMarkdown,
  normalizeMarkdown,
  useComposerEditor,
  useEditorIsEmpty,
} from "./editor";
import { noteEditorShown, reopenEditor, takeHeldTyping, useEditingStore } from "./editing-store";
import { focusComposer } from "./focus-registry";
import { isTooLong, LengthCounter, lengthError } from "./length-counter";
import { type LinkDraft, linkDraftAt, LinkPopover } from "./link-popover";
import { tidyMarkdown, unsupportedMarkdown } from "./markdown";
import { joinNames } from "./send";
import { SuggestionMenu } from "./suggestion-menu";
import { createTriggerStore } from "./use-trigger-state";

export interface MessageEditorProps {
  /** `channel` lets the @ menu put the channel's members first. */
  message: Pick<MessageView, "id" | "board" | "text" | "revision" | "re" | "task"> &
    Partial<Pick<MessageView, "channel" | "attachments">>;
  /** Called when the editor closes (saved or canceled). */
  onDone?: () => void;
}

const EDITOR_HEIGHT = "max-h-80 min-h-[1lh]";
const NO_FILES: FileView[] = [];

/** The files a save added, by its request, so a refused save can put them back. */
const addedBySave = new WeakMap<object, ReadyFile[]>();

/** The editor's upload tray. */
export function editTray(board: string, id: string): string {
  return `edit:${board}/${id}`;
}

export function MessageEditor({ message, onDone }: MessageEditorProps) {
  const briefOfTask = message.re === null && message.task != null;
  const before = message.attachments ?? NO_FILES;
  // The files the tray starts with: the message's when the editor opened, so a live update of
  // the message never resets the chips (or cancels new uploads) while it is edited.
  const [initialFiles] = useState(before);
  const tray = editTray(message.board, message.id);
  const files = useComposerFiles(tray, message.board);
  const allowEmpty = briefOfTask || files.items.length > 0;
  const [waiting, setWaiting] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<Pick<FileView, "id" | "name">[] | null>(null);
  const drop = useFileDrop({
    label: "Drop files to add to this message",
    enabled: files.enabled,
    onFiles: (picked) => files.attach(picked),
  });

  const reopen = useEditingStore((state) =>
    state.reopen?.id === message.id ? state.reopen : null,
  );
  // Reopened after a refused save: the files that save added come back as chips too.
  const [addedFiles] = useState(() => reopen?.files ?? []);

  // The message's files start as ready chips; what is left when the editor closes (new uploads
  // of a canceled edit) is discarded. Files the message carries are never discarded here.
  useEffect(() => {
    uploads.clear(tray);
    if (initialFiles.length > 0) {
      uploads.restore(
        tray,
        message.board,
        initialFiles.map((file) => ({ ...file, view: file })),
        { carried: true },
      );
    }
    if (addedFiles.length > 0) uploads.restore(tray, message.board, addedFiles);
    return () => uploads.clear(tray);
  }, [tray, message.board, initialFiles, addedFiles]);
  const stopEditing = useEditingStore((state) => state.stopEditing);
  const [initial] = useState(() => reopen?.markdown ?? message.text);
  const [trigger] = useState(createTriggerStore);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [length, setLength] = useState(initial.length);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const loses = unsupportedMarkdown(message.text);
  /**
   * The message as this editor writes it, set when the editor opens. Saving that same text is
   * no change: the editor rewrites some Markdown ("* one" as "- one") without changing it, so
   * comparing with the stored text would send an edit nobody made.
   */
  const baseline = useRef<string | null>(null);

  // Up in the composer waits to see a row draw this editor (composer.tsx).
  useEffect(() => noteEditorShown(message.id), [message.id]);

  const edit = useBoardMutation(
    api.board.edit,
    (store, a) =>
      patchMessageEverywhere(store, a.board, a.id, (m) => {
        if (a.text === undefined && a.attachments === undefined) return m;
        const next = editedMessage(m, a.text ?? m.text, Date.now());
        if (a.attachments === undefined) return next;
        // Files the message had keep their views; new ones are this tab's uploads.
        const views = a.attachments.flatMap((id) => {
          const view = m.attachments?.find((file) => file.id === id) ?? localFileView(id);
          return view ? [view] : [];
        });
        const result: MessageView = { ...next, attachments: views };
        if (views.length === 0) delete result.attachments;
        return result;
      }),
    {
      errorToast: false,
      onSuccess: (_result, a) => {
        addedBySave.delete(a);
      },
      onError: (error, a) => {
        const added = addedBySave.get(a) ?? [];
        addedBySave.delete(a);
        // Runs after this editor has closed, so it opens a fresh one with the text and the
        // files the save added.
        if (
          (a.text !== undefined || added.length > 0) &&
          reopenEditor(a.id, a.text ?? message.text, errorText(error), added)
        ) {
          return;
        }
        // No editor to put them back in: they would be left on the server unattached.
        uploads.discardFiles(added.map((file) => file.id));
        toastManager.add({
          type: "error",
          title: "Your edit wasn't saved.",
          description: errorText(error),
        });
      },
    },
  );

  const measure = useDebouncer(
    (editor: Editor) => {
      if (!editor.isDestroyed) setLength(getComposerMarkdown(editor).length);
    },
    { wait: 150, onUnmount: (debouncer) => debouncer.cancel() },
  );

  const close = useStableCallback(() => {
    stopEditing();
    onDone?.();
    focusComposer();
  });

  const save = useStableCallback((editor: Editor, confirmed = false): boolean => {
    const text = getComposerMarkdown(editor);
    const items = uploads.list(tray);
    const empty = text.trim() === "" && items.length === 0;
    const refused =
      (empty && !briefOfTask) ||
      isTooLong(text.length) ||
      items.some((item) => item.status === "failed");
    if (!refused && items.some(inFlight)) {
      setWaiting(true);
      return true;
    }
    // Every other way out ends a save that waited.
    setWaiting(false);
    if (refused) return true;
    const ids = items.flatMap((item) => (item.fileId ? [item.fileId] : []));
    const { dropped, changed } = filesChange(before, ids);
    if (dropped.length > 0 && !confirmed) {
      setConfirmRemove(dropped);
      return true;
    }
    // Not `??=`: React Compiler 1.0 skips a component that uses it.
    if (baseline.current === null) baseline.current = normalizeMarkdown(editor, message.text);
    const sameText = text === baseline.current || text === tidyMarkdown(message.text);
    if (sameText && !changed) {
      close();
      return true;
    }
    // The chips are handed to the save, so closing discards nothing.
    const taken = uploads.take(tray);
    const request = {
      board: message.board,
      id: message.id,
      revision: message.revision,
      ...(sameText ? {} : { text }),
      ...(changed ? { attachments: ids } : {}),
    };
    const added = taken.filter((item) => !item.carried).map(readyFileOf);
    if (added.length > 0) addedBySave.set(request, added);
    edit.mutate(request);
    close();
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

  const cancel = useStableCallback((): boolean => {
    close();
    return true;
  });
  const openLink = useStableCallback((editor: Editor): boolean => {
    setLinkDraft(linkDraftAt(editor));
    return true;
  });
  const onChange = useStableCallback((editor: Editor) => measure.maybeExecute(editor));
  const onCreate = useStableCallback((editor: Editor) => {
    // Reopened after a refused save, the editor holds that text, not the message's.
    baseline.current = reopen
      ? normalizeMarkdown(editor, message.text)
      : getComposerMarkdown(editor);
  });
  // Up in a message box opened this editor: what was typed there since goes in after the text,
  // and an Enter pressed there saves it.
  const onFocus = useStableCallback((editor: Editor) => {
    const typed = takeHeldTyping(message.id);
    if (typed.text !== "") editor.commands.insertContent({ type: "text", text: typed.text });
    if (typed.submit) save(editor);
  });
  const placeholder = useStableCallback(() => "Edit message");

  const editor = useComposerEditor({
    initialMarkdown: initial,
    placeholder,
    ariaLabel: "Edit message",
    autoFocus: true,
    // You opened it (Edit, or Up in a message box), unless a refused save opened it again.
    focusBehindPopup: reopen === null,
    className: EDITOR_HEIGHT,
    trigger,
    keys: { submit: save, cancel },
    onLink: openLink,
    onChange,
    onCreate,
    onFocus,
    onFiles: takeFiles,
    onAttach: openPicker,
  });
  // A save that waits for its files goes when the last one finishes, or stops when one fails.
  useEffect(() => {
    if (!waiting) return;
    return uploads.whenSettled(tray, (result) => {
      setWaiting(false);
      if (result === "ready" && editor) save(editor);
    });
  }, [waiting, tray, save, editor]);
  const isEmpty = useEditorIsEmpty(editor);
  const tooLong = isTooLong(length);
  const nothingLeft = isEmpty && files.items.length === 0 && !briefOfTask;
  const failed = files.summary.failed;
  const uploading = files.summary.uploading;
  const question = confirmRemove ? removeFilesQuestion(confirmRemove) : null;

  return (
    <div className="relative mt-1" {...drop.dropProps}>
      {drop.overlay}
      <ComposerCard
        attachments={files.items.length > 0 ? <AttachmentTray composer={tray} /> : null}
        banners={files.notice ? [files.notice] : []}
        bodyRef={setAnchor}
        body={
          <>
            {reopen ? (
              <p className="px-1 pb-1.5 text-destructive-foreground text-xs" role="alert">
                Not saved: {reopen.error}
              </p>
            ) : null}
            {nothingLeft && editor ? (
              <p className="px-1 pb-1.5 text-muted-foreground text-xs">
                A message needs text or a file. Delete it instead.
              </p>
            ) : null}
            {failed.length > 0 ? (
              <p className="px-1 pb-1.5 text-destructive-foreground text-xs" role="alert">
                {failedUploadText(failed)}
              </p>
            ) : null}
            {loses.length > 0 ? (
              <p className="px-1 pb-1.5 text-warning-foreground text-xs">
                This message has {joinNames(loses)}. Saving it here removes{" "}
                {loses.length === 1 && loses[0] !== "checkboxes" ? "it" : "them"}.
              </p>
            ) : null}
            <SuggestionMenu
              anchor={anchor}
              editor={editor}
              scope={message.channel ? { board: message.board, channel: message.channel } : null}
              trigger={trigger}
            />
            {editor ? (
              <ComposerEditorContent editor={editor} />
            ) : (
              <div aria-hidden="true" className={cn(EDITOR_CLASS, EDITOR_HEIGHT)}>
                {initial}
              </div>
            )}
          </>
        }
        validation={lengthError(length)}
        footerStart={
          <>
            {files.enabled ? <AttachButton disabled={!editor} onOpen={files.openPicker} /> : null}
            {/* Wraps between its two halves in a narrow panel instead of cutting off. */}
            <span className="min-w-0 flex-1 ps-1 text-2xs leading-3.5 text-muted-foreground">
              <span className="whitespace-nowrap">Escape to cancel ·</span>{" "}
              <span className="whitespace-nowrap">Enter to save</span>
            </span>
          </>
        }
        footerEnd={
          <>
            <LengthCounter length={length} />
            <Button onClick={close} size="xs" type="button" variant="ghost">
              Cancel
            </Button>
            <Button
              aria-busy={waiting || undefined}
              disabled={
                !editor || (!allowEmpty && isEmpty) || tooLong || failed.length > 0 || waiting
              }
              onClick={() => {
                if (editor) save(editor);
              }}
              size="xs"
              type="button"
            >
              {waiting && uploading > 0 ? (
                <>
                  <Spinner className="size-3.5" />
                  {uploadingLabel(uploading)}
                </>
              ) : (
                "Save"
              )}
            </Button>
          </>
        }
        onSubmit={() => {
          if (editor) save(editor);
        }}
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
      <ConfirmDialog
        confirmLabel="Remove"
        description={question?.description}
        onConfirm={() => {
          setConfirmRemove(null);
          if (editor) save(editor, true);
        }}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(null);
        }}
        open={confirmRemove !== null}
        title={question?.title ?? ""}
      />
    </div>
  );
}
