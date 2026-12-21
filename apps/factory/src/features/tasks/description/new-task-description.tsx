// The New task dialog's description (D153): the task description editor's extensions, menus and
// toolbars (the / menu, # task links, @mentions, checklists, images and files), without
// autosave. Its text goes to the dialog on every change; pasted, dropped or picked files upload
// into the text, and the dialog sends the ones the text still shows with the create. Loaded
// lazily by new-task-dialog.tsx.
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useQueryClient } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";

import { LinkPopover, type LinkDraft, linkDraftAt } from "~/features/chat/composer/link-popover";
import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";
import { useAttachPicker } from "~/features/files/attach-button";
import { useFileDrop } from "~/features/files/drop-target";
import { useFilesEnabled } from "~/features/files/files-settings";
import type { Picked } from "~/features/files/intake";

import {
  DescriptionMenus,
  EDITOR_CLASS,
  editorOf,
  pasteIntoDescription,
  PhoneToolbar,
  repairFirstDoc,
  SelectionToolbar,
  useCaretAnchor,
} from "./description-editor";
import { descriptionExtensions, getDescriptionMarkdown } from "./extensions";
import { createFileInserter, type FileInserter } from "./file-image";
import type { SlashStorage } from "./slash-menu";
import { cachedTaskStatus, useTaskReferenceRefresh } from "./task-ref-status";

/** What the New task dialog can ask of its description. */
export interface NewTaskDescriptionHandle {
  /** Uploads files into the text (a paste or drop elsewhere in the dialog). */
  insert: (picked: Picked, options?: { pasted?: boolean }) => void;
  /** Whether a file is still uploading. */
  busy: () => boolean;
  /** The text and uploaded files now, before the dialog has drawn their last change. */
  read: () => { markdown: string; files: readonly string[] } | null;
}

export interface NewTaskDescriptionProps {
  board: string;
  /** The upload tray's name (file-image.ts descriptionTray takes it as the ID). */
  draftId: string;
  initialMarkdown: string;
  /** Files uploaded into a draft that came back (a refused create). */
  initialFiles: readonly string[];
  onChange: (markdown: string) => void;
  /** Every file uploaded into the text so far. */
  onFiles: (files: readonly string[]) => void;
  ref?: Ref<NewTaskDescriptionHandle>;
}

export default function NewTaskDescription({
  board,
  draftId,
  initialMarkdown,
  initialFiles,
  onChange,
  onFiles,
  ref,
}: NewTaskDescriptionProps) {
  const filesEnabled = useFilesEnabled();
  const phone = useMediaQuery("max-sm");
  const queryClient = useQueryClient();
  const [trigger] = useState(createTriggerStore);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [caret, setCaret] = useState<HTMLDivElement | null>(null);
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const inserter = useRef<FileInserter | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const filesOn = useRef(filesEnabled);
  const dropAt = useRef<number | null>(null);
  const escapeFromMenu = useRef(false);
  useEffect(() => {
    filesOn.current = filesEnabled;
  }, [filesEnabled]);

  const changed = useStableCallback(onChange);
  const filesChanged = useStableCallback(onFiles);
  const picker = useAttachPicker((picked) =>
    inserter.current?.insert({ files: picked, folders: [] } satisfies Picked),
  );

  const [setup] = useState(() => {
    let plainPaste = false;
    return {
      extensions: descriptionExtensions({
        placeholder: () => "Add a description…",
        trigger,
        taskStatus: (task) => cachedTaskStatus(queryClient, board, task),
      }),
      editorProps: {
        attributes: {
          class: `${EDITOR_CLASS} min-h-24`,
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Description",
          "aria-autocomplete": "list",
          "aria-haspopup": "listbox",
        },
        handleKeyDown: (view: EditorView, event: KeyboardEvent) => {
          const mod = event.metaKey || event.ctrlKey;
          if (mod && event.shiftKey && event.key.toLowerCase() === "v") plainPaste = true;
          // Mod+Shift+U adds a link, as in the task's editor.
          if (mod && event.shiftKey && event.key.toLowerCase() === "u") {
            const editor = editorOf(view);
            if (editor) setLinkDraft(linkDraftAt(editor));
            event.preventDefault();
            return true;
          }
          return false;
        },
        handleDrop: (view: EditorView, event: DragEvent) => {
          if (!event.dataTransfer?.types.includes("Files")) return false;
          dropAt.current =
            view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
          // The wrapper's drop target takes the files (useFileDrop below).
          return true;
        },
        handlePaste: (view: EditorView, event: ClipboardEvent) => {
          const plain = plainPaste;
          plainPaste = false;
          return pasteIntoDescription(view, event, {
            plain,
            inserter: filesOn.current ? inserter.current : null,
          });
        },
      },
    };
  });

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    autofocus: false,
    content: initialMarkdown,
    contentType: "markdown",
    extensions: setup.extensions,
    editorProps: setup.editorProps,
    onCreate: ({ editor: created }) => {
      editorRef.current = created;
      repairFirstDoc(created);
      const storage = created.storage as unknown as { descriptionSlash?: SlashStorage };
      if (storage.descriptionSlash) {
        storage.descriptionSlash.actions = { openFilePicker: () => picker.open() };
      }
      inserter.current = createFileInserter({
        editor: () => created,
        board,
        id: draftId,
        existing: () => [],
        added: initialFiles,
        countShownOnly: true,
        onAdded: () => {
          filesChanged(inserter.current?.added() ?? []);
          changed(getDescriptionMarkdown(created));
        },
      });
    },
    onUpdate: ({ editor: updated }) => changed(getDescriptionMarkdown(updated)),
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
  });

  // Closing the dialog stops uploads still running: no task will carry them.
  useEffect(() => () => inserter.current?.destroy(), []);

  useImperativeHandle(
    ref,
    () => ({
      insert: (picked, options) => {
        if (filesOn.current) inserter.current?.insert(picked, options);
      },
      busy: () => inserter.current?.busy() ?? false,
      read: () => {
        const current = editorRef.current;
        if (!current || current.isDestroyed) return null;
        return {
          markdown: getDescriptionMarkdown(current),
          files: inserter.current?.added() ?? [],
        };
      },
    }),
    [],
  );

  const drop = useFileDrop({
    label: "Drop files to add to the description",
    enabled: filesEnabled,
    onFiles: (picked) => {
      const at = dropAt.current;
      dropAt.current = null;
      inserter.current?.insert(picked, at === null ? {} : { at });
    },
  });
  const caretStyle = useCaretAnchor(editor, trigger, box);
  useTaskReferenceRefresh(editor, board);

  return (
    <div
      className="relative rounded-lg border border-input bg-background px-3 py-2 shadow-xs/5 ring-ring/24 transition-shadow focus-within:border-ring focus-within:ring-[3px] dark:bg-input/32"
      // The link popover has its own form, whose submit must not create the task.
      onSubmit={(event) => event.stopPropagation()}
      onKeyDownCapture={(event) => {
        escapeFromMenu.current = event.key === "Escape" && trigger.get() !== null;
        if (event.key !== "Escape" || !linkDraft) return;
        event.preventDefault();
        event.stopPropagation();
        setLinkDraft(null);
        requestAnimationFrame(() => editor?.commands.focus());
      }}
      onKeyDown={(event) => {
        // Let ProseMirror close the menu before the dialog's Escape closes the dialog.
        if (event.key === "Escape" && escapeFromMenu.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      ref={setBox}
      {...drop.dropProps}
    >
      <EditorContent editor={editor} />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-px [--chat-composer-drawer-inset:0rem]"
        ref={setCaret}
        style={caretStyle}
      />
      {drop.overlay}
      {picker.input}
      {editor ? (
        <>
          <DescriptionMenus
            anchor={phone && toolbar ? toolbar : caret}
            board={board}
            editor={editor}
            files={filesEnabled}
            trigger={trigger}
          />
          {phone ? null : (
            <SelectionToolbar editor={editor} onLink={() => setLinkDraft(linkDraftAt(editor))} />
          )}
          {phone && focused ? (
            <PhoneToolbar
              barRef={setToolbar}
              editor={editor}
              inDialog
              onImage={filesEnabled ? () => picker.open() : null}
            />
          ) : null}
          <LinkPopover
            anchor={box}
            draft={linkDraft}
            editor={editor}
            onClose={() => setLinkDraft(null)}
          />
        </>
      ) : null}
    </div>
  );
}
