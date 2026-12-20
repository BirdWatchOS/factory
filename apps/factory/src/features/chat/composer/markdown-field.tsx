// A dialog's Markdown field uses the same editor and controls as the reply composer. With
// `files`, it has the composer's upload tray above the editor and the attach button (Mod+U), and
// pasted files go to that tray.
// After t3code@cba2f06 apps/web/src/components/chat/CompactComposerControlsMenu.tsx (icon controls).
// After t3code@cba2f06 apps/web/src/components/chat/ChatComposer.tsx (formatting controls).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { ComposerControl } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerControl";
import {
  SharedTooltipTrigger,
  useSharedTooltip,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import type { Editor } from "@tiptap/core";
import { ALargeSmall, AtSignIcon, SmileIcon } from "lucide-react";
import { useRef, useState } from "react";

import { EmojiPicker } from "~/components/emoji-picker";
import { AttachButton } from "~/features/files/attach-button";
import { AttachmentTray } from "~/features/files/attachment-tray";
import type { ComposerFiles } from "~/features/files/composer-files";
import type { Picked } from "~/features/files/intake";

import {
  ComposerEditorContent,
  getComposerMarkdown,
  EDITOR_CLASS,
  useComposerEditor,
} from "./editor";
import { FormattingToolbar } from "./formatting-toolbar";
import { type LinkDraft, linkDraftAt, LinkPopover } from "./link-popover";
import { type MentionScope, SuggestionMenu } from "./suggestion-menu";
import { createTriggerStore } from "./use-trigger-state";

export interface MarkdownFieldProps {
  initialMarkdown: string;
  onChange: (markdown: string) => void;
  placeholder: string;
  ariaLabel: string;
  onSubmit: () => void;
  autoFocus?: boolean;
  mentionScope?: MentionScope | null;
  className?: string;
  /** The field's files: its tray's key and the dialog's useComposerFiles. */
  files?: { tray: string; state: ComposerFiles } | undefined;
}

const HEIGHT = "min-h-32 max-h-64";
const EMOJI_TIP = { render: () => "Add emoji", contentKey: "markdown-add-emoji" } as const;

export function MarkdownField({
  initialMarkdown,
  onChange,
  placeholder,
  ariaLabel,
  onSubmit,
  autoFocus = false,
  mentionScope = null,
  className,
  files,
}: MarkdownFieldProps) {
  const [trigger] = useState(createTriggerStore);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const escapeFromMenu = useRef(false);
  const submit = useStableCallback(() => {
    onSubmit();
    return true;
  });
  const change = useStableCallback((editor: Editor) => onChange(getComposerMarkdown(editor)));
  const getPlaceholder = useStableCallback(() => placeholder);
  const openLink = useStableCallback((editor: Editor) => {
    setLinkDraft(linkDraftAt(editor));
    return true;
  });
  const cancel = useStableCallback(() => false);
  const takeFiles = useStableCallback((picked: Picked): boolean => {
    if (!files?.state.enabled) return false;
    files.state.attach(picked, { pasted: true });
    return true;
  });
  const openPicker = useStableCallback((): boolean => {
    if (!files?.state.enabled) return false;
    files.state.openPicker();
    return true;
  });
  const editor = useComposerEditor({
    initialMarkdown,
    placeholder: getPlaceholder,
    ariaLabel,
    autoFocus,
    className: HEIGHT,
    trigger,
    keys: { multiline: true, submit, cancel },
    onLink: openLink,
    onChange: change,
    onFiles: takeFiles,
    onAttach: openPicker,
  });
  const emojiTip = useSharedTooltip(EMOJI_TIP, !!editor);
  return (
    <div
      className={cn(
        "relative rounded-lg border border-input bg-background text-sm shadow-xs/5 ring-ring/24 transition-shadow [--chat-composer-drawer-inset:0.75rem] focus-within:border-ring focus-within:ring-[3px] dark:bg-input/32",
        className,
      )}
      data-chat-composer-form="true"
      onSubmit={(event) => {
        // The link popover has its own form, whose submit must not create the task or thread.
        event.stopPropagation();
      }}
      onKeyDownCapture={(event) => {
        escapeFromMenu.current = event.key === "Escape" && trigger.get() !== null;
        if (event.key !== "Escape" || (!linkDraft && !emojiOpen)) return;
        event.preventDefault();
        event.stopPropagation();
        setLinkDraft(null);
        setEmojiOpen(false);
        requestAnimationFrame(() => editor?.commands.focus());
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.stopPropagation();
        // Let ProseMirror dismiss the suggestion before stopping the dialog's Escape handler.
        if (event.key === "Escape" && escapeFromMenu.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {toolbarOpen ? (
        <FormattingToolbar
          editor={editor}
          onLink={() => {
            if (editor) openLink(editor);
          }}
        />
      ) : null}
      {files && files.state.items.length > 0 ? (
        <div className="min-w-0 px-3 pt-3">
          <AttachmentTray composer={files.tray} />
        </div>
      ) : null}
      <div
        className={cn(
          "relative px-3 pb-2",
          files && files.state.items.length > 0 ? "pt-1" : "pt-3",
        )}
        ref={setAnchor}
      >
        <SuggestionMenu anchor={anchor} editor={editor} scope={mentionScope} trigger={trigger} />
        {editor ? (
          <ComposerEditorContent editor={editor} />
        ) : (
          <div aria-hidden className={cn(EDITOR_CLASS, HEIGHT, "text-muted-foreground")}>
            {placeholder}
          </div>
        )}
      </div>
      <div className="flex items-center gap-0.5 px-2 pb-2">
        {files?.state.enabled ? (
          <AttachButton disabled={!editor} onOpen={files.state.openPicker} />
        ) : null}
        <SharedTooltipTrigger
          label="Formatting"
          render={
            <ComposerControl
              type="button"
              aria-label="Formatting"
              aria-pressed={toolbarOpen}
              size="sm"
              onClick={() => setToolbarOpen(!toolbarOpen)}
            />
          }
        >
          <ALargeSmall />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label="Mention someone"
          render={
            <ComposerControl
              type="button"
              aria-label="Mention someone"
              size="sm"
              disabled={!editor}
              onClick={() => editor?.chain().focus().insertContent(" @").run()}
            />
          }
        >
          <AtSignIcon />
        </SharedTooltipTrigger>
        <EmojiPicker
          open={emojiOpen}
          onOpenChange={setEmojiOpen}
          onPick={(glyph) => {
            editor?.chain().focus().insertContent(glyph).run();
            window.setTimeout(() => editor?.commands.focus(), 0);
          }}
          trigger={
            <ComposerControl
              type="button"
              {...(emojiTip ?? {})}
              aria-label="Add emoji"
              size="sm"
              disabled={!editor}
            >
              <SmileIcon />
            </ComposerControl>
          }
        />
      </div>
      <LinkPopover
        anchor={anchor}
        draft={linkDraft}
        editor={editor}
        onClose={() => {
          setLinkDraft(null);
          editor?.commands.focus();
        }}
      />
      {files?.state.pickerInput}
    </div>
  );
}
