"use client";
// The first message of a conversation that does not exist yet (New message, D152). It is the
// composer's own editor in the composer card: formatting, @ for people (the picked ones first)
// and : for emoji, Enter to send. Its text is a saved draft of the New message page, so it
// survives changes to To: and leaving the page. Sending starts the conversation (direct.start)
// with one idempotency key per text, so a send retried after a lost answer posts once.
// Files can be added once the conversation exists: they belong to its direct board.
// After t3code@cba2f06 apps/web/src/components/chat/ChatComposer.tsx (the composer card).
import {
  ComposerControl,
  ComposerControlIcon,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerControl";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useDebouncer } from "@tanstack/react-pacer";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useEditorState } from "@tiptap/react";
import { ALargeSmall } from "lucide-react";
import { useState } from "react";

import { ComposerCard } from "~/features/chat/composer";
import { drafts, useDraftsHydrated, useDraftsStore } from "~/features/chat/composer/drafts-store";
import {
  ComposerEditorContent,
  EDITOR_CLASS,
  getComposerMarkdown,
  loadMarkdown,
  serializeDoc,
  useComposerEditor,
} from "~/features/chat/composer/editor";
import { FormattingToolbar } from "~/features/chat/composer/formatting-toolbar";
import { isTooLong, LengthCounter, lengthError } from "~/features/chat/composer/length-counter";
import { type LinkDraft, linkDraftAt, LinkPopover } from "~/features/chat/composer/link-popover";
import { SendButton } from "~/features/chat/composer/send-button";
import { SuggestionMenu } from "~/features/chat/composer/suggestion-menu";
import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";
import { newKey } from "~/lib/board";

/** The New message page's one draft: what you write before the conversation exists. */
export const NEW_MESSAGE_DRAFT = "dm/new";

const HEIGHT = "max-h-[max(36px,calc(40vh-4rem))] min-h-7 text-sm leading-5";
const NO_BANNERS: never[] = [];

/**
 * The text and the idempotency key of a first send. A text sent before (its answer lost) keeps
 * its key, so sending it again finds the message it already posted.
 */
export function firstSend(draft: { idempotencyKey: string | null }): string {
  return draft.idempotencyKey ?? newKey();
}

export function FirstMessage({
  people,
  placeholder,
  pending,
  onSend,
  onSent,
}: {
  /** The picked people's principals: the @ menu puts them first. */
  people: readonly string[];
  placeholder: string;
  /** A send is on its way: the box waits. */
  pending: boolean;
  /** Sends the text with its key; resolves true once the conversation has it. */
  onSend: (text: string, idempotencyKey: string) => Promise<boolean>;
  /** Called once a send landed and the box is empty again. */
  onSent: () => void;
}) {
  const hydrated = useDraftsHydrated();
  return hydrated ? (
    <LiveFirstMessage
      onSend={onSend}
      onSent={onSent}
      pending={pending}
      people={people}
      placeholder={placeholder}
    />
  ) : (
    <ComposerCard
      banners={NO_BANNERS}
      body={
        <div aria-hidden="true" className={`${EDITOR_CLASS} ${HEIGHT} text-placeholder`}>
          {placeholder}
        </div>
      }
      footerEnd={<SendButton disabled />}
    />
  );
}

function LiveFirstMessage({
  people,
  placeholder,
  pending,
  onSend,
  onSent,
}: {
  people: readonly string[];
  placeholder: string;
  pending: boolean;
  onSend: (text: string, idempotencyKey: string) => Promise<boolean>;
  onSent: () => void;
}) {
  const [initial] = useState(() => drafts.get(NEW_MESSAGE_DRAFT));
  const [trigger] = useState(createTriggerStore);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const toolbarOpen = useDraftsStore(
    (state) => state.drafts[NEW_MESSAGE_DRAFT]?.toolbarOpen ?? false,
  );
  const length = useDraftsStore((state) => state.drafts[NEW_MESSAGE_DRAFT]?.markdown.length ?? 0);
  // As the composer does: the document is taken now and written out 300ms after typing stops.
  const saveDraft = useDebouncer(
    (editor: Editor, doc: PMNode) => drafts.saveText(NEW_MESSAGE_DRAFT, serializeDoc(editor, doc)),
    { wait: 300, onUnmount: (debouncer) => debouncer.flush() },
  );

  const submit = useStableCallback((editor: Editor): boolean => {
    saveDraft.flush();
    const text = getComposerMarkdown(editor);
    if (text.trim() === "" || isTooLong(text.length) || pending) return true;
    const key = firstSend(drafts.get(NEW_MESSAGE_DRAFT));
    // The key is kept with the text until the send lands: a retry of the same text reuses it.
    drafts.restore(NEW_MESSAGE_DRAFT, { markdown: text, idempotencyKey: key }, true);
    void onSend(text, key).then((sent) => {
      if (!sent) return;
      loadMarkdown(editor, "");
      drafts.clearText(NEW_MESSAGE_DRAFT);
      onSent();
    });
    return true;
  });
  const openLink = useStableCallback((editor: Editor): boolean => {
    setLinkDraft(linkDraftAt(editor));
    return true;
  });
  const onChange = useStableCallback((editor: Editor) =>
    saveDraft.maybeExecute(editor, editor.state.doc),
  );
  const getPlaceholder = useStableCallback(() => placeholder);
  const editor = useComposerEditor({
    initialMarkdown: initial.markdown,
    placeholder: getPlaceholder,
    ariaLabel: placeholder,
    autoFocus: true,
    className: HEIGHT,
    trigger,
    keys: { submit },
    onLink: openLink,
    onChange,
  });
  const isEmpty = useEditorState({ editor, selector: ({ editor: e }) => e?.isEmpty ?? true });

  return (
    <ComposerCard
      banners={NO_BANNERS}
      body={
        <>
          <SuggestionMenu
            anchor={anchor}
            editor={editor}
            scope={{ members: people, label: "this conversation", peopleOnly: true }}
            trigger={trigger}
          />
          {editor ? (
            <ComposerEditorContent editor={editor} />
          ) : (
            <div aria-hidden="true" className={`${EDITOR_CLASS} ${HEIGHT} text-placeholder`}>
              {placeholder}
            </div>
          )}
        </>
      }
      bodyRef={setAnchor}
      footerEnd={
        <>
          <LengthCounter length={length} />
          <SendButton disabled={isEmpty || pending || isTooLong(length)} />
        </>
      }
      footerStart={
        <SharedTooltipTrigger
          label="Formatting"
          render={
            <ComposerControl
              aria-label="Formatting"
              aria-pressed={toolbarOpen}
              onClick={() => drafts.setToolbarOpen(NEW_MESSAGE_DRAFT, !toolbarOpen)}
              size="sm"
            />
          }
        >
          <ComposerControlIcon icon={ALargeSmall} />
        </SharedTooltipTrigger>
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
      validation={lengthError(length)}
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

/** Puts the New message draft into an existing conversation's empty draft, once it is found. */
export function carryFirstMessage(target: string): void {
  const draft = drafts.get(NEW_MESSAGE_DRAFT);
  if (draft.markdown.trim() === "") return;
  if (drafts.get(target).markdown.trim() !== "") return;
  drafts.restore(target, { markdown: draft.markdown, idempotencyKey: null }, true);
  drafts.clearText(NEW_MESSAGE_DRAFT);
}
