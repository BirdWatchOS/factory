// The Tiptap editor behind the composer and the inline message editor, as a React hook. The
// extensions and the Markdown helpers live in editor-core.ts, so tests build the same editor.
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";

import { type Picked, takePastedFiles } from "~/features/files/intake";

import { holdKey, holdTyped } from "./editing-store";
import { composerExtensions, INPUT_RULES } from "./editor-core";
import { coarsePointer, type SubmitKeyHandlers } from "./extensions/submit-keys";
import { looksLikeMarkdown } from "./markdown";
import type { TriggerStore } from "./use-trigger-state";

export { getComposerMarkdown, loadMarkdown, normalizeMarkdown, serializeDoc } from "./editor-core";

export const EDITOR_CLASS =
  "composer-tiptap -m-1 block overflow-y-auto p-1 whitespace-pre-wrap wrap-break-word bg-transparent text-sm leading-5 text-foreground focus:outline-none max-sm:pointer-coarse:text-base";

export interface ComposerEditorConfig {
  initialMarkdown: string;
  /** Read whenever the empty editor paints its placeholder. */
  placeholder: () => string;
  ariaLabel: string;
  autoFocus: boolean;
  /**
   * Autofocus even while the page is marked as behind a popup. For an editor the person opened
   * themselves (Edit, or Up in a message box): a menu that is still closing must not keep the
   * cursor out of it. Without it, an editor behind an open dialog leaves focus in the dialog.
   */
  focusBehindPopup?: boolean;
  /** Height limits and the like, added to EDITOR_CLASS. */
  className: string;
  trigger: TriggerStore;
  keys: SubmitKeyHandlers;
  /** Mod+Shift+U. */
  onLink: (editor: Editor) => boolean;
  onChange: (editor: Editor) => void;
  onFocus?: (editor: Editor) => void;
  /**
   * Files pasted into the editor (the paste rule in features/files/intake.ts). Returns false
   * when this composer takes no files (uploads aren't set up), so the paste goes on as usual.
   */
  onFiles?: (picked: Picked) => boolean;
  /** Mod+U: opens the file picker. Returns false when there is none. */
  onAttach?: () => boolean;
  /** Once, when the editor holds its first text (before anyone can type). */
  onCreate?: (editor: Editor) => void;
  /**
   * A box that sends messages (not a message being edited or a field). Alt+Up and Alt+Down move
   * between channels from it, as in Slack (MESSAGE_BOX in shell/shortcuts.ts).
   */
  messageBox?: boolean;
}

/** Tiptap puts the editor on its view's DOM node. */
function editorOf(view: EditorView): Editor | null {
  return (view.dom as HTMLElement & { editor?: Editor }).editor ?? null;
}

function insideCode(view: EditorView): boolean {
  const { $from } = view.state.selection;
  if ($from.parent.type.spec.code) return true;
  const code = view.state.schema.marks.code;
  return code !== undefined && code.isInSet(view.state.storedMarks ?? $from.marks()) !== undefined;
}

/**
 * A composer editor. Every callback in `config` must be stable (useStableCallback): the
 * extensions are built once per editor.
 */
export function useComposerEditor(config: ComposerEditorConfig): Editor | null {
  // The label the editor's element shows; it follows config.ariaLabel (the effect below).
  const label = useRef(config.ariaLabel);
  const [setup] = useState(() => {
    // Mod+Shift+V pastes as plain text, so remember it until the paste arrives.
    let plainPaste = false;
    return {
      content: config.initialMarkdown,
      autofocus: config.autoFocus && !coarsePointer(),
      focusBehindPopup: config.focusBehindPopup === true,
      extensions: composerExtensions({
        placeholder: config.placeholder,
        trigger: config.trigger,
        keys: config.keys,
        onLink: config.onLink,
      }),
      editorProps: {
        // Read again on every transaction, so a new label reaches the element.
        attributes: (): Record<string, string> => ({
          class: cn(EDITOR_CLASS, config.className),
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": label.current,
          "aria-autocomplete": "list",
          "aria-haspopup": "listbox",
          ...(config.messageBox ? { "data-message-box": "" } : {}),
        }),
        handleKeyDown: (_view: EditorView, event: KeyboardEvent) => {
          // While the box holds typing for an opening edit (editing-store.ts holdTyping),
          // Backspace and Enter go to that edit too: Enter never sends what is in this box.
          if (
            config.messageBox === true &&
            !event.isComposing &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            (event.key === "Backspace" || event.key === "Enter") &&
            holdKey(event.key === "Enter" && event.shiftKey ? "Shift+Enter" : event.key)
          ) {
            event.preventDefault();
            return true;
          }
          if (
            (event.metaKey || event.ctrlKey) &&
            !event.shiftKey &&
            !event.altKey &&
            event.key.toLowerCase() === "u" &&
            config.onAttach?.()
          ) {
            event.preventDefault();
            return true;
          }
          if (
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            event.key.toLowerCase() === "v"
          ) {
            plainPaste = true;
          }
          return false;
        },
        // Up just opened your last message for editing, and its editor has not taken focus yet:
        // what you type goes to that editor (editing-store.ts holdTyping), not into this box.
        handleTextInput: (_view: EditorView, _from: number, _to: number, text: string) =>
          config.messageBox === true && holdTyped(text),
        handlePaste: (view: EditorView, event: ClipboardEvent) => {
          const plain = plainPaste;
          plainPaste = false;
          const data = event.clipboardData;
          if (!data) return false;
          if (data.files.length > 0) {
            const picked = takePastedFiles(data);
            if (picked && config.onFiles?.(picked)) {
              event.preventDefault();
              return true;
            }
          }
          const text = data.getData("text/plain");
          // Formatted text (HTML) is parsed by the editor and stored as Markdown anyway.
          if (plain || insideCode(view) || data.getData("text/html") !== "") return false;
          if (!looksLikeMarkdown(text)) return false;
          const editor = editorOf(view);
          if (!editor) return false;
          event.preventDefault();
          return editor.commands.insertContent(text, { contentType: "markdown" });
        },
      },
    };
  });
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    content: setup.content,
    contentType: "markdown",
    // Autofocus by hand, so a composer that mounts behind an open modal (a New thread or New
    // task dialog over the thread panel) never pulls focus out of the dialog.
    autofocus: false,
    extensions: setup.extensions,
    editorProps: setup.editorProps,
    enableInputRules: INPUT_RULES,
    onCreate: ({ editor }) => {
      if (setup.autofocus) {
        requestAnimationFrame(() => {
          if (editor.isDestroyed) return;
          if (setup.focusBehindPopup || !behindModal(editor.view.dom)) editor.commands.focus("end");
        });
      }
      config.onCreate?.(editor);
    },
    onUpdate: ({ editor }) => config.onChange(editor),
    onFocus: ({ editor }) => config.onFocus?.(editor),
  });
  // A new label ("Message Toan Nguyen, Maya" becomes "Message Toan Nguyen") reaches the mounted
  // editor: an empty transaction applies its attributes again and repaints the placeholder (the
  // composers whose words change use the label's words for it too).
  const ariaLabel = config.ariaLabel;
  useEffect(() => {
    if (!editor || editor.isDestroyed || label.current === ariaLabel) return;
    label.current = ariaLabel;
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
  }, [editor, ariaLabel]);
  return editor;
}

/**
 * Whether the editor is empty, kept current. useEditorState's snapshot holds no editor until the
 * first transaction after the editor is created, so the selector reads `editor` itself: an editor
 * that opens on text (a draft, or a message to edit) never reads as empty meanwhile.
 */
export function useEditorIsEmpty(editor: Editor | null): boolean {
  return useEditorState({ editor, selector: () => editor?.isEmpty ?? true }) ?? true;
}

/** Base UI's mark on the page outside an open popup: menus and popovers set it too, not only dialogs. */
const POPUP_MARK = "data-base-ui-inert";

/**
 * True while `element` sits in the inert background of an open popup (a dialog, a menu, a
 * popover). Base UI marks the page outside a popup while the popup is open, and takes the mark
 * away when it closes. A mark with no open popup outside the marked page (the popup closed, or is
 * only animating out) keeps nothing out, so it counts as no popup at all.
 */
export function behindModal(element: Element): boolean {
  if (!element.isConnected) return false;
  if (element.closest("[inert]") !== null) return true;
  if (element.closest(`[${POPUP_MARK}]`) === null) return false;
  return openPopupOutsideMark(element.ownerDocument.body);
}

/** Whether a part of the page left unmarked (a popup's portal) holds an open popup. */
function openPopupOutsideMark(body: Element): boolean {
  return Array.from(body.children).some(
    (child) =>
      !child.hasAttribute(POPUP_MARK) &&
      (child.matches("[data-open]") || child.querySelector("[data-open]") !== null),
  );
}

export function ComposerEditorContent({ editor }: { editor: Editor | null }) {
  return <EditorContent editor={editor} />;
}
