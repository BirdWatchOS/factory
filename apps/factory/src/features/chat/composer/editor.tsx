// The Tiptap editor behind the composer and the inline message editor, as a React hook. The
// extensions and the Markdown helpers live in editor-core.ts, so tests build the same editor.
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import { useState } from "react";

import { composerExtensions, INPUT_RULES } from "./editor-core";
import { coarsePointer, type SubmitKeyHandlers } from "./extensions/submit-keys";
import { looksLikeMarkdown } from "./markdown";
import type { TriggerStore } from "./use-trigger-state";

export {
  getComposerMarkdown,
  loadMarkdown,
  normalizeMarkdown,
  refreshPlaceholder,
  serializeDoc,
} from "./editor-core";

export const EDITOR_CLASS =
  "composer-tiptap -m-1 block overflow-y-auto p-1 whitespace-pre-wrap wrap-break-word bg-transparent text-sm leading-5 text-foreground focus:outline-none max-sm:pointer-coarse:text-base";

export interface ComposerEditorConfig {
  initialMarkdown: string;
  /** Read whenever the empty editor paints its placeholder. */
  placeholder: () => string;
  ariaLabel: string;
  autoFocus: boolean;
  /** Height limits and the like, added to EDITOR_CLASS. */
  className: string;
  trigger: TriggerStore;
  keys: SubmitKeyHandlers;
  /** Mod+Shift+U. */
  onLink: (editor: Editor) => boolean;
  onChange: (editor: Editor) => void;
  onFocus?: (editor: Editor) => void;
  /** Once, when the editor holds its first text (before anyone can type). */
  onCreate?: (editor: Editor) => void;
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
  const [setup] = useState(() => {
    // Mod+Shift+V pastes as plain text, so remember it until the paste arrives.
    let plainPaste = false;
    return {
      content: config.initialMarkdown,
      autofocus: config.autoFocus && !coarsePointer(),
      extensions: composerExtensions({
        placeholder: config.placeholder,
        trigger: config.trigger,
        keys: config.keys,
        onLink: config.onLink,
      }),
      editorProps: {
        attributes: {
          class: cn(EDITOR_CLASS, config.className),
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": config.ariaLabel,
          "aria-autocomplete": "list",
          "aria-haspopup": "listbox",
        },
        handleKeyDown: (_view: EditorView, event: KeyboardEvent) => {
          if (
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            event.key.toLowerCase() === "v"
          ) {
            plainPaste = true;
          }
          return false;
        },
        handlePaste: (view: EditorView, event: ClipboardEvent) => {
          const plain = plainPaste;
          plainPaste = false;
          const data = event.clipboardData;
          if (!data) return false;
          const text = data.getData("text/plain");
          if (data.files.length > 0 && text === "") {
            event.preventDefault();
            toastManager.add({ type: "info", title: "Files can't be attached yet." });
            return true;
          }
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
  return useEditor({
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
          if (!editor.isDestroyed && !behindModal(editor.view.dom)) editor.commands.focus("end");
        });
      }
      config.onCreate?.(editor);
    },
    onUpdate: ({ editor }) => config.onChange(editor),
    onFocus: ({ editor }) => config.onFocus?.(editor),
  });
}

/** True while `element` sits in the inert background of an open modal dialog. */
export function behindModal(element: Element): boolean {
  if (!element.isConnected) return false;
  return element.closest("[inert], [data-base-ui-inert]") !== null;
}

export function ComposerEditorContent({ editor }: { editor: Editor | null }) {
  return <EditorContent editor={editor} />;
}
