// Editing a message in place: the same editor as the composer, inside the message row.
// Enter saves, Escape cancels. The new text shows at once; if the server refuses, the editor
// opens again with your text and the reason.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useDebouncer } from "@tanstack/react-pacer";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";

import { useBoardMutation } from "~/data/mutations";
import { editedMessage, patchMessageEverywhere } from "~/data/optimistic";
import { api } from "~/lib/api";
import { errorText, type MessageView } from "~/lib/board";

import { ComposerCard } from "./composer";
import {
  ComposerEditorContent,
  EDITOR_CLASS,
  getComposerMarkdown,
  normalizeMarkdown,
  useComposerEditor,
} from "./editor";
import { noteEditorShown, reopenEditor, useEditingStore } from "./editing-store";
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
    Partial<Pick<MessageView, "channel">>;
  /** Called when the editor closes (saved or canceled). */
  onDone?: () => void;
}

const EDITOR_HEIGHT = "max-h-80 min-h-[1lh]";

export function MessageEditor({ message, onDone }: MessageEditorProps) {
  const allowEmpty = message.re === null && message.task != null;
  const reopen = useEditingStore((state) =>
    state.reopen?.id === message.id ? state.reopen : null,
  );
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
      patchMessageEverywhere(store, a.board, a.id, (m) =>
        a.text === undefined ? m : editedMessage(m, a.text, Date.now()),
      ),
    {
      errorToast: false,
      onError: (error, a) => {
        // Runs after this editor has closed, so it opens a fresh one with the text.
        if (a.text !== undefined && reopenEditor(a.id, a.text, errorText(error))) return;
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

  const save = useStableCallback((editor: Editor): boolean => {
    const text = getComposerMarkdown(editor);
    if ((!allowEmpty && text.trim() === "") || isTooLong(text.length)) return true;
    baseline.current ??= normalizeMarkdown(editor, message.text);
    if (text === baseline.current || text === tidyMarkdown(message.text)) {
      close();
      return true;
    }
    edit.mutate({ board: message.board, id: message.id, text, revision: message.revision });
    close();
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
  const placeholder = useStableCallback(() => "Edit message");

  const editor = useComposerEditor({
    initialMarkdown: initial,
    placeholder,
    ariaLabel: "Edit message",
    autoFocus: true,
    className: EDITOR_HEIGHT,
    trigger,
    keys: { submit: save, cancel },
    onLink: openLink,
    onChange,
    onCreate,
  });
  const isEmpty = useEditorState({ editor, selector: ({ editor: e }) => e?.isEmpty ?? true });
  const tooLong = isTooLong(length);

  return (
    <div className="mt-1">
      <ComposerCard
        banners={[]}
        bodyRef={setAnchor}
        body={
          <>
            {reopen ? (
              <p className="px-1 pb-1.5 text-destructive-foreground text-xs" role="alert">
                Not saved: {reopen.error}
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
          <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
            Escape to cancel · Enter to save
          </span>
        }
        footerEnd={
          <>
            <LengthCounter length={length} />
            <Button onClick={close} size="xs" type="button" variant="ghost">
              Cancel
            </Button>
            <Button
              disabled={!editor || (!allowEmpty && isEmpty) || tooLong}
              onClick={() => {
                if (editor) save(editor);
              }}
              size="xs"
              type="button"
            >
              Save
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
      </ComposerCard>
    </div>
  );
}
