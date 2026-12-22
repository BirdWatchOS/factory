// The task description editor (D153): typed into directly, saved as you type
// (use-description-save.ts), with a / menu, # task links, @mentions, checklists, images and files.
// Loaded lazily by task-description.tsx, so opening a task loads no editor code. On desktop a
// small toolbar floats over selected text; at phone width a fixed toolbar sits above the
// keyboard instead and the / menu opens above it. Escape leaves the editor and saves. Other
// people's text comes in as a change of only the part that differs (extensions.ts
// loadDescription), so the caret stays put and Undo never takes their text out.
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  AtSignIcon,
  BoldIcon,
  CodeIcon,
  Heading2Icon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  type LucideIcon,
  SlashIcon,
  StrikethroughIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { CopyButton } from "~/components/copy-button";
import { call, callNow, callOnLeave } from "~/data/call";
import { LinkPopover, type LinkDraft, linkDraftAt } from "~/features/chat/composer/link-popover";
import {
  type MenuEntry,
  MenuList,
  SuggestionMenu,
  useHighlight,
  useMenuKeys,
} from "~/features/chat/composer/suggestion-menu";
import {
  createTriggerStore,
  type TriggerState,
  type TriggerStore,
  useTriggerState,
} from "~/features/chat/composer/use-trigger-state";
import { useAttachPicker } from "~/features/files/attach-button";
import { useFileDrop } from "~/features/files/drop-target";
import { useFilesEnabled } from "~/features/files/files-settings";
import { type Picked, takePastedFiles } from "~/features/files/intake";
import { taskQueries } from "~/features/tasks/queries";
import { taskTitle } from "~/features/tasks/task-title";
import { api } from "~/lib/api";

import {
  descriptionExtensions,
  getDescriptionMarkdown,
  hasTable,
  loadDescription,
  looksLikeDescriptionMarkdown,
  normalizeDescription,
  parseDescription,
  refreshFileImages,
  validDoc,
} from "./extensions";
import { applyCodeScroll, CODE_BLOCK, CODE_BLOCK_BUTTONS, type CodeCarry } from "./code-carry";
import { descriptionImageUrl } from "./description-view";
import { createFileInserter, type FileInserter } from "./file-image";
import { mergeDescriptions } from "./merge";
import { filterSlashItems, type SlashStorage } from "./slash-menu";
import {
  cachedTaskStatus,
  hasTaskReference,
  useTaskReferenceRefresh,
  useTaskStatuses,
} from "./task-ref-status";
import { filterTasks } from "./task-ref-suggestion";
import {
  clearStoredDraft,
  DescriptionSaver,
  type DescriptionView,
  offerStoredDraft,
  readStoredDraft,
  type SaveStatus,
  type StoredDraft,
} from "./use-description-save";

/** The most often "is editing" is sent while typing. */
export const EDITING_HINT_MS = 10_000;

/** What the task panel can ask of a loaded editor. */
export interface DescriptionEditorHandle {
  /** Whether it holds text the server has not confirmed. */
  dirty: () => boolean;
  /** Puts a history version's text in and saves it as a restore. */
  restore: (text: string, version: string) => Promise<void>;
  /** Whether the editor is there to type in. */
  ready: () => boolean;
  /** Puts the caret in the editor. */
  focus: () => void;
  /** The editor's text now (Compare shows it as yours). */
  draft: () => string;
  /** Compare → Keep mine. */
  keepMine: () => void;
  /** Compare → Use theirs. Throws when the draft could not be kept in history. */
  useTheirs: () => Promise<void>;
  /** Compare → Edit theirs: their text in the editor, the draft beside it to copy from. */
  editTheirs: () => Promise<void>;
  /**
   * Takes over the read-only view's code blocks as they were: each one's scroll, and keyboard
   * focus in the block that had it (code-carry.ts). `focus`: false when the person's own way in
   * (a click, Tab or a key) puts the caret elsewhere.
   */
  keepCode: (carry: CodeCarry, focus: boolean) => void;
}

/** How the person came in before the editor loaded: where they clicked, and what they typed. */
export interface DescriptionEntry {
  /** The click's place in the window, or null for the end of the text (Tab, Enter). */
  at: { x: number; y: number } | null;
  /** Keys typed while the editor loaded ("/" opens the menu). */
  typed: string;
}

export interface DescriptionEditorProps {
  board: string;
  id: string;
  /** The server's description: the editor takes a newer one when it has nothing unsaved. */
  server: DescriptionView;
  /** The task root's files, so a new one is refused past the task's file limit. */
  files: readonly string[];
  /** The task's files whose preview is ready: their images load it, as the read-only view's do. */
  previews: readonly string[];
  /** Put the caret in at once (the person clicked or tabbed in), or null to load quietly. */
  entry: DescriptionEntry | null;
  /**
   * Whether the editor has drawn: true in the frame its text is first on the page, so the task
   * panel takes the read-only view away in that same frame; false when it goes.
   */
  onDrawn: (drawn: boolean) => void;
  /** Status changes, for the status line under the editor. */
  onStatus: (status: SaveStatus) => void;
  /** A confirmed save; `files`: it changed the task's files (added ones, or a restore). */
  onSaved: (description: DescriptionView, files: boolean) => void;
  /** Where focus goes after Escape, so a second Escape closes the panel. */
  onLeave: () => void;
  ref?: Ref<DescriptionEditorHandle>;
}

export const EDITOR_CLASS =
  "composer-tiptap description-editor block min-h-6 whitespace-pre-wrap wrap-break-word bg-transparent text-sm leading-6 text-foreground focus:outline-none max-sm:pointer-coarse:text-base";

/** Tiptap puts the editor on its view's DOM node. */
export function editorOf(view: EditorView): Editor | null {
  return (view.dom as HTMLElement & { editor?: Editor }).editor ?? null;
}

function insideCode(view: EditorView): boolean {
  const { $from } = view.state.selection;
  if ($from.parent.type.spec.code) return true;
  const code = view.state.schema.marks.code;
  return code !== undefined && code.isInSet(view.state.storedMarks ?? $from.marks()) !== undefined;
}

/**
 * Puts other text in the editor (extensions.ts loadDescription). Mid-composition (an IME), it
 * waits for the composition to end, then merges what was composed meanwhile and reports it as a
 * change (`onLater`).
 */
function replaceText(editor: Editor, markdown: string, onLater: () => void): void {
  if (editor.isDestroyed) return;
  if (!editor.view.composing) {
    loadDescription(editor, markdown);
    return;
  }
  const before = getDescriptionMarkdown(editor);
  const dom = editor.view.dom;
  const done = () => {
    dom.removeEventListener("compositionend", done);
    // After the composition's own change.
    setTimeout(() => {
      if (editor.isDestroyed) return;
      const merged = mergeDescriptions(before, markdown, getDescriptionMarkdown(editor));
      loadDescription(editor, merged.ok ? merged.text : markdown);
      onLater();
    }, 0);
  };
  dom.addEventListener("compositionend", done);
}

/**
 * A paste into a description editor: files upload into the text (`inserter`, null with files
 * turned off), and Markdown text is parsed. False leaves the paste to the editor.
 */
export function pasteIntoDescription(
  view: EditorView,
  event: ClipboardEvent,
  { plain, inserter }: { plain: boolean; inserter: FileInserter | null },
): boolean {
  const data = event.clipboardData;
  if (!data) return false;
  // With files turned off, a pasted file is not taken; text still pastes.
  if (data.files.length > 0 && inserter) {
    const picked = takePastedFiles(data);
    if (picked) {
      event.preventDefault();
      inserter.insert(picked, { pasted: true });
      return true;
    }
  }
  const text = data.getData("text/plain");
  if (plain || insideCode(view) || data.getData("text/html") !== "") return false;
  if (!looksLikeDescriptionMarkdown(text) && !hasTable(text)) return false;
  const editor = editorOf(view);
  if (!editor) return false;
  event.preventDefault();
  if (hasTable(text)) {
    toastManager.add({ type: "info", title: "Tables aren't supported yet; kept as text." });
  }
  // Parsed and made valid here: TipTap would insert the parse unchecked (parseDescription).
  return editor.commands.insertContent(parseDescription(editor, text).content);
}

/** Makes the first doc valid: Markdown can parse to content the schema refuses (validDoc). */
export function repairFirstDoc(editor: Editor): void {
  const first = editor.state.doc;
  const valid = validDoc(editor.schema, first);
  if (valid === first) return;
  editor.view.dispatch(
    editor.state.tr
      .replaceWith(0, first.content.size, valid.content)
      .setMeta("addToHistory", false)
      .setMeta("preventUpdate", true),
  );
}

/** Puts the caret where the person clicked (or at the end) and types what they typed meanwhile. */
function enter(editor: Editor, entry: DescriptionEntry): void {
  if (editor.isDestroyed) return;
  const pos = entry.at ? editor.view.posAtCoords({ left: entry.at.x, top: entry.at.y }) : null;
  if (pos) editor.chain().focus().setTextSelection(pos.pos).run();
  else editor.commands.focus("end");
  if (entry.typed !== "") {
    // Typed as text input, so the / and # menus open as they would.
    const { from, to } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.insertText(entry.typed, from, to));
  }
}

/**
 * Where the caret goes in a scrolled code block that takes keyboard focus: on the first line whose
 * text reaches the block's visible left edge, there, so the code stays where it is scrolled to
 * and the arrow keys go on from what shows. null: no line reaches it (the caret then goes to the
 * block's start).
 */
function visibleCodePosition(view: EditorView, pre: HTMLElement): number | null {
  const box = pre.getBoundingClientRect();
  const style = getComputedStyle(pre);
  const line = Number.parseFloat(style.lineHeight) || 20;
  const top = box.top + (Number.parseFloat(style.paddingTop) || 0);
  const lines = Math.max(
    1,
    Math.round((pre.scrollHeight - (Number.parseFloat(style.paddingTop) || 0)) / line),
  );
  for (let index = 0; index < lines; index++) {
    const y = top + (index + 0.5) * line;
    if (y > box.bottom) break;
    const found = view.posAtCoords({ left: box.left + 1, top: y });
    if (!found) continue;
    const at = view.coordsAtPos(found.pos);
    if (at.left >= box.left - 1 && at.left <= box.right) return found.pos;
  }
  return null;
}

/**
 * Takes over the read-only view's code blocks: their scroll, and focus (keepCode). Focus on a
 * block's Download or Copy goes to the editor's same button; focus on its code puts the caret in
 * the code.
 */
function keepCodeBlocks(editor: Editor, carry: CodeCarry, focus: boolean): void {
  if (editor.isDestroyed) return;
  const blocks = [...editor.view.dom.querySelectorAll(CODE_BLOCK)];
  const pres = blocks.map((block) => block.querySelector<HTMLPreElement>("pre"));
  applyCodeScroll(pres, carry);
  if (!focus || !carry.focus) return;
  const block = blocks[carry.focus.block];
  if (!block) return;
  if (carry.focus.button !== null) {
    const buttons = block.querySelectorAll<HTMLElement>(CODE_BLOCK_BUTTONS);
    buttons[carry.focus.button]?.focus({ preventScroll: true });
    return;
  }
  const pre = pres[carry.focus.block];
  if (!pre) return;
  // The code's own element is the node's content: its start is the code's first character.
  const code = pre.querySelector("code");
  const pos =
    visibleCodePosition(editor.view, pre) ?? (code ? editor.view.posAtDOM(code, 0) : null);
  if (pos === null) return;
  editor.chain().focus(pos, { scrollIntoView: false }).run();
  // Putting the caret in may scroll the code to it; the code stays where it was.
  applyCodeScroll(pres, carry);
}

/** A session ID for this editor: the server keeps one conflict draft per session. */
function newSession(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

// ---------- the # and / menus ----------

function TaskMenu({
  board,
  state,
  trigger,
  editor,
  anchor,
}: {
  board: string;
  state: TriggerState;
  trigger: TriggerStore;
  editor: Editor;
  anchor: HTMLElement | null;
}) {
  const { data, isPending } = useQuery(taskQueries.open(board));
  const tasks = filterTasks(
    (data?.tasks ?? []).map((task) => ({
      n: Number(task.root.id),
      title: taskTitle(task.root, task.title),
    })),
    state.query,
  );
  const ids = tasks.map((task) => String(task.n));
  const { activeId, setActive } = useHighlight(state.query, ids);
  const pick = (id: string) => state.pick({ n: Number(id) });
  useMenuKeys(trigger, ids, activeId, setActive, pick);
  const entries: MenuEntry[] = tasks.map((task) => ({
    id: String(task.n),
    group: null,
    content: (
      <>
        <span className="shrink-0 text-muted-foreground tabular-nums">#{task.n}</span>
        <span className="min-w-0 truncate font-medium">{task.title}</span>
      </>
    ),
  }));
  return (
    <MenuList
      activeId={activeId}
      anchor={anchor}
      editor={editor}
      emptyText={isPending ? "Loading tasks…" : "No open task matches."}
      entries={entries}
      label="Tasks"
      onHighlight={setActive}
      onPick={pick}
    />
  );
}

function SlashMenu({
  state,
  trigger,
  editor,
  anchor,
  files,
}: {
  state: TriggerState;
  trigger: TriggerStore;
  editor: Editor;
  anchor: HTMLElement | null;
  files: boolean;
}) {
  const items = filterSlashItems(state.query, { files });
  const ids = items.map((item) => item.id);
  const { activeId, setActive } = useHighlight(state.query, ids);
  const pick = (id: string) => state.pick({ id });
  useMenuKeys(trigger, ids, activeId, setActive, pick);
  // A "/" that matches nothing is just a slash.
  if (items.length === 0) return null;
  const entries: MenuEntry[] = items.map((item) => ({
    id: item.id,
    group: null,
    content: (
      <>
        <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
        {item.hint ? (
          <span className="shrink-0 font-mono text-muted-foreground">{item.hint}</span>
        ) : null}
      </>
    ),
  }));
  return (
    <MenuList
      activeId={activeId}
      anchor={anchor}
      editor={editor}
      emptyText=""
      entries={entries}
      label="Insert"
      onHighlight={setActive}
      onPick={pick}
    />
  );
}

export function DescriptionMenus({
  board,
  editor,
  trigger,
  anchor,
  files,
}: {
  board: string;
  editor: Editor;
  trigger: TriggerStore;
  anchor: HTMLElement | null;
  files: boolean;
}) {
  const state = useTriggerState(trigger);
  if (!state) return null;
  if (state.kind === "task") {
    return (
      <TaskMenu anchor={anchor} board={board} editor={editor} state={state} trigger={trigger} />
    );
  }
  if (state.kind === "slash") {
    return (
      <SlashMenu anchor={anchor} editor={editor} files={files} state={state} trigger={trigger} />
    );
  }
  return <SuggestionMenu anchor={anchor} editor={editor} trigger={trigger} />;
}

/**
 * Where the menus open: a strip at the caret's line, as wide as a menu, so they open just above
 * the text being typed. At phone width, the toolbar above the keyboard.
 */
export function useCaretAnchor(
  editor: Editor | null,
  trigger: TriggerStore,
  box: HTMLElement | null,
): CSSProperties | undefined {
  const state = useTriggerState(trigger);
  if (!editor || !state || !box) return undefined;
  // Read when a trigger opens or its query changes: the caret moves only then.
  const coords = editor.view.coordsAtPos(state.range.from);
  const rect = box.getBoundingClientRect();
  const width = Math.min(rect.width, 320);
  return {
    top: coords.top - rect.top,
    left: Math.max(0, Math.min(coords.left - rect.left, rect.width - width)),
    width,
  };
}

// ---------- the toolbars ----------

interface Tool {
  id: string;
  label: string;
  icon: LucideIcon;
  isActive: (editor: Editor) => boolean;
  run: (editor: Editor) => void;
}

const MARK_TOOLS: Tool[] = [
  {
    id: "bold",
    label: "Bold",
    icon: BoldIcon,
    isActive: (e) => e.isActive("bold"),
    run: (e) => e.chain().focus().toggleBold().run(),
  },
  {
    id: "italic",
    label: "Italic",
    icon: ItalicIcon,
    isActive: (e) => e.isActive("italic"),
    run: (e) => e.chain().focus().toggleItalic().run(),
  },
  {
    id: "strike",
    label: "Strikethrough",
    icon: StrikethroughIcon,
    isActive: (e) => e.isActive("strike"),
    run: (e) => e.chain().focus().toggleStrike().run(),
  },
  {
    id: "code",
    label: "Code",
    icon: CodeIcon,
    isActive: (e) => e.isActive("code"),
    run: (e) => e.chain().focus().toggleCode().run(),
  },
];

const BLOCK_TOOLS: Tool[] = [
  {
    id: "heading",
    label: "Heading",
    icon: Heading2Icon,
    isActive: (e) => e.isActive("heading"),
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: "taskList",
    label: "Checklist",
    icon: ListChecksIcon,
    isActive: (e) => e.isActive("taskList"),
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
];

const PHONE_TOOLS: Tool[] = [
  MARK_TOOLS[0]!,
  MARK_TOOLS[1]!,
  BLOCK_TOOLS[0]!,
  BLOCK_TOOLS[1]!,
  {
    id: "bulletList",
    label: "Bulleted list",
    icon: ListIcon,
    isActive: (e) => e.isActive("bulletList"),
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  MARK_TOOLS[3]!,
];

function ToolButton({ tool, editor, active }: { tool: Tool; editor: Editor; active: boolean }) {
  return (
    <SharedTooltipTrigger
      label={tool.label}
      render={
        <Toggle
          aria-label={tool.label}
          onMouseDown={(event) => event.preventDefault()}
          onPressedChange={() => tool.run(editor)}
          pressed={active}
          size="sm"
        />
      }
    >
      <tool.icon aria-hidden="true" />
    </SharedTooltipTrigger>
  );
}

function useActiveTools(editor: Editor, tools: readonly Tool[]): Record<string, boolean> {
  return (
    useEditorState({
      editor,
      selector: ({ editor: e }) => {
        const out: Record<string, boolean> = { link: e?.isActive("link") ?? false };
        for (const tool of tools) out[tool.id] = e ? tool.isActive(e) : false;
        return out;
      },
    }) ?? {}
  );
}

/** Over selected text, on desktop: marks, a link, a heading and a checklist. */
export function SelectionToolbar({ editor, onLink }: { editor: Editor; onLink: () => void }) {
  const tools = [...MARK_TOOLS, ...BLOCK_TOOLS];
  const active = useActiveTools(editor, tools);
  return (
    <BubbleMenu
      className="flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 shadow-lg"
      editor={editor}
      options={{ placement: "top" }}
      shouldShow={({ editor: e, state }) =>
        e.isEditable && !state.selection.empty && !e.isActive("codeBlock") && !e.isActive("image")
      }
    >
      {MARK_TOOLS.map((tool) => (
        <ToolButton active={active[tool.id] ?? false} editor={editor} key={tool.id} tool={tool} />
      ))}
      <SharedTooltipTrigger
        label="Link"
        render={
          <Toggle
            aria-label="Link"
            onMouseDown={(event) => event.preventDefault()}
            onPressedChange={onLink}
            pressed={active.link ?? false}
            size="sm"
          />
        }
      >
        <LinkIcon aria-hidden="true" />
      </SharedTooltipTrigger>
      {BLOCK_TOOLS.map((tool) => (
        <ToolButton active={active[tool.id] ?? false} editor={editor} key={tool.id} tool={tool} />
      ))}
    </BubbleMenu>
  );
}

/** The keyboard's top edge, as a distance from the window's bottom (0 with no keyboard). */
function useKeyboardInset(enabled: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = typeof window === "undefined" ? null : window.visualViewport;
    if (!enabled || !viewport) return;
    const update = () =>
      setInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [enabled]);
  return inset;
}

/** At phone width, while the editor has focus: a toolbar fixed above the keyboard. */
export function PhoneToolbar({
  editor,
  onImage,
  barRef,
  inDialog = false,
}: {
  editor: Editor;
  onImage: (() => void) | null;
  barRef: (node: HTMLDivElement | null) => void;
  /**
   * The editor is in a dialog (New task): the bar is drawn in the page's body, above the dialog.
   * Inside the dialog's popup it would sit against the popup, not the screen: the popup's
   * transform holds fixed elements. Presses on it still count as inside the dialog (it stays in
   * the dialog's React tree).
   */
  inDialog?: boolean;
}) {
  const active = useActiveTools(editor, PHONE_TOOLS);
  const inset = useKeyboardInset(true);
  const insert = (text: string) => editor.chain().focus().insertContent(text).run();
  const bar = (
    <div
      aria-label="Formatting"
      className={`fixed inset-x-0 ${inDialog ? "z-[55]" : "z-40"} flex items-center gap-0.5 overflow-x-auto border-t border-border bg-background px-2 py-1 pb-safe [--chat-composer-drawer-inset:0rem]`}
      data-description-toolbar=""
      ref={barRef}
      role="toolbar"
      style={{ bottom: inset }}
    >
      {PHONE_TOOLS.map((tool) => (
        <ToolButton active={active[tool.id] ?? false} editor={editor} key={tool.id} tool={tool} />
      ))}
      {onImage ? (
        <Button
          aria-label="Image or file"
          onClick={onImage}
          onMouseDown={(event) => event.preventDefault()}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <ImageIcon aria-hidden="true" />
        </Button>
      ) : null}
      <Button
        aria-label="Mention a person"
        onClick={() => insert(" @")}
        onMouseDown={(event) => event.preventDefault()}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <AtSignIcon aria-hidden="true" />
      </Button>
      <Button
        aria-label="Insert"
        onClick={() => insert(" /")}
        onMouseDown={(event) => event.preventDefault()}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <SlashIcon aria-hidden="true" />
      </Button>
    </div>
  );
  return inDialog ? createPortal(bar, document.body) : bar;
}

// ---------- the editor ----------

/** Draws the images again, after the composition (an accent, Japanese input) when one is open. */
function refreshImagesWhenIdle(editor: Editor): void {
  if (editor.isDestroyed) return;
  if (!editor.view.composing) {
    refreshFileImages(editor);
    return;
  }
  editor.view.dom.addEventListener(
    "compositionend",
    () => setTimeout(() => refreshImagesWhenIdle(editor), 0),
    { once: true },
  );
}

export default function DescriptionEditor({
  board,
  id,
  server,
  files,
  previews,
  entry,
  onDrawn,
  onStatus,
  onSaved,
  onLeave,
  ref,
}: DescriptionEditorProps) {
  const filesEnabled = useFilesEnabled();
  const phone = useMediaQuery("max-sm");
  const queryClient = useQueryClient();
  useTaskStatuses(board, hasTaskReference(server.text));
  const [trigger] = useState(createTriggerStore);
  const [session] = useState(newSession);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [caret, setCaret] = useState<HTMLDivElement | null>(null);
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const [offer, setOffer] = useState<StoredDraft | null>(() => {
    const stored = readStoredDraft(board, id);
    return offerStoredDraft(stored, server) ? stored : null;
  });
  const [theirsDraft, setTheirsDraft] = useState<string | null>(null);
  const saver = useRef<DescriptionSaver | null>(null);
  const inserter = useRef<FileInserter | null>(null);
  const filesRef = useRef(files);
  const previewsRef = useRef(previews);
  // Files uploaded in this editor: the task carries them once a save sends them, before its files
  // list says so.
  const uploadedHere = useRef(new Set<string>());
  const filesOn = useRef(filesEnabled);
  const lastHint = useRef(0);
  const dropAt = useRef<number | null>(null);
  const entered = useRef(false);
  const editorRef = useRef<Editor | null>(null);
  useEffect(() => {
    // A live update of the task passes a new list with the same files: nothing is drawn again.
    const changed =
      files.length !== filesRef.current.length ||
      files.some((file, index) => file !== filesRef.current[index]);
    filesRef.current = files;
    previewsRef.current = previews;
    filesOn.current = filesEnabled;
    if (!changed) return;
    // The task's files changed (one was removed from the task): its images are drawn again.
    const current = editorRef.current;
    if (current) refreshImagesWhenIdle(current);
  }, [files, previews, filesEnabled]);

  // An image of a file removed from the task shows as its name, as the read-only view shows it. A
  // file uploaded here counts from the moment its image goes in: the inserter lists it as added
  // before it puts the image in the text.
  const carried = useStableCallback(
    (file: string) =>
      filesRef.current.includes(file) ||
      uploadedHere.current.has(file) ||
      (inserter.current?.added().includes(file) ?? false),
  );
  // The same picture as the read-only view's: the preview once it is ready.
  const imageSource = useStableCallback((file: string) =>
    descriptionImageUrl(file, previewsRef.current.includes(file)),
  );
  const status = useStableCallback(onStatus);
  const saved = useStableCallback(onSaved);
  const leave = useStableCallback(onLeave);

  const picker = useAttachPicker((picked) =>
    inserter.current?.insert({ files: picked, folders: [] } satisfies Picked),
  );

  const sendEditingHint = useStableCallback(() => {
    const now = Date.now();
    if (now - lastHint.current < EDITING_HINT_MS) return;
    lastHint.current = now;
    void callNow("mutation", api.taskDescription.editing, { board, id }).catch(() => {});
  });

  const [setup] = useState(() => {
    let plainPaste = false;
    return {
      extensions: descriptionExtensions({
        placeholder: () => "Add description…",
        trigger,
        taskStatus: (task) => cachedTaskStatus(queryClient, board, task),
        carried,
        imageSource,
      }),
      editorProps: {
        attributes: {
          class: EDITOR_CLASS,
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Description",
          "aria-autocomplete": "list",
          "aria-haspopup": "listbox",
        },
        handleKeyDown: (view: EditorView, event: KeyboardEvent) => {
          if (event.key === "Escape" && !trigger.hasMenu() && !trigger.get()) {
            event.preventDefault();
            view.dom.blur();
            leave();
            return true;
          }
          const mod = event.metaKey || event.ctrlKey;
          if (mod && event.shiftKey && event.key.toLowerCase() === "v") plainPaste = true;
          // Mod+Shift+U adds a link, as in the composer (Mod+K stays the quick switcher's).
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
    content: server.text,
    contentType: "markdown",
    extensions: setup.extensions,
    editorProps: setup.editorProps,
    editable: offer === null,
    onCreate: ({ editor: created }) => {
      // The stored text, made valid for the schema before anything edits it (validDoc).
      repairFirstDoc(created);
      const storage = created.storage as unknown as { descriptionSlash?: SlashStorage };
      if (storage.descriptionSlash) {
        storage.descriptionSlash.actions = { openFilePicker: () => picker.open() };
      }
      const normalize = (text: string) => normalizeDescription(created, text);
      inserter.current = createFileInserter({
        editor: () => created,
        board,
        id,
        existing: () => filesRef.current,
        onAdded: () => {
          for (const file of inserter.current?.added() ?? []) uploadedHere.current.add(file);
          saver.current?.change();
        },
      });
      saver.current = new DescriptionSaver({
        board,
        id,
        session,
        newSession,
        base: { text: getDescriptionMarkdown(created), revision: server.revision },
        normalize,
        read: () => getDescriptionMarkdown(created),
        send: (args) => call("action", api.taskDescription.save, args),
        sendOnLeave: (args) => callOnLeave("action", api.taskDescription.save, args),
        // Only the files to add: the server adds them to the task's list as it is then.
        addFiles: () => {
          const added = inserter.current?.added() ?? [];
          return added.length === 0 ? undefined : [...added];
        },
        onFilesSaved: (sent) => inserter.current?.saved(sent),
        onFilesRefused: (message) => {
          inserter.current?.drop();
          toastManager.add({
            type: "error",
            title: "The file was not added to the task",
            description: message,
          });
        },
        replaceText: (text) => replaceText(created, text, () => saver.current?.change()),
        onStatus: (next) => status(next),
        onSaved: (answer, sent) =>
          saved(
            answer.description,
            (sent.addAttachments?.length ?? 0) > 0 || sent.restoredFrom !== undefined,
          ),
      });
    },
    onUpdate: () => {
      // Marked as changed; the Markdown is read when a save needs it.
      saver.current?.change();
      sendEditingHint();
    },
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      void saver.current?.flush();
    },
  });

  // Before the drawn effect below, so the task panel can reach the editor as it swaps in.
  useLayoutEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Before the browser paints: EditorContent (a child, so its layout work runs first) has put the
  // editor's text on the page, and the read-only view leaves in the same frame.
  const drawn = useStableCallback(onDrawn);
  useLayoutEffect(() => {
    if (!editor) return;
    drawn(true);
    return () => drawn(false);
  }, [editor, drawn]);

  useTaskReferenceRefresh(editor, board);

  // The person clicked or typed before the editor loaded: the caret goes there, once the editor
  // has drawn.
  useEffect(() => {
    if (!editor || !entry || entered.current) return;
    entered.current = true;
    const frame = requestAnimationFrame(() => enter(editor, entry));
    return () => cancelAnimationFrame(frame);
  }, [editor, entry]);

  // The tab hidden: save now. The page going away: save with keepalive (a big one stays in the
  // stored draft).
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void saver.current?.flush();
    };
    const pagehide = () => saver.current?.leave();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", pagehide);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", pagehide);
    };
  }, []);

  // Closing the panel saves what is left, then lets go.
  useEffect(
    () => () => {
      const current = saver.current;
      if (current) void current.flush().finally(() => current.destroy());
      inserter.current?.destroy();
    },
    [],
  );

  // Someone else saved, and this editor has nothing unsaved: their text comes in place.
  useEffect(() => {
    if (!editor || !saver.current) return;
    const text = saver.current.serverChanged(server);
    if (text !== null) replaceText(editor, text, () => saver.current?.change());
  }, [editor, server]);

  useImperativeHandle(
    ref,
    () => ({
      dirty: () => saver.current?.dirty ?? false,
      restore: async (text: string, version: string) => {
        await saver.current?.restore(text, version);
      },
      ready: () => editorRef.current !== null && !editorRef.current.isDestroyed,
      focus: () => editorRef.current?.commands.focus(),
      draft: () => saver.current?.text ?? "",
      keepMine: () => saver.current?.keepMine(),
      useTheirs: async () => {
        await saver.current?.useTheirs();
      },
      editTheirs: async () => {
        const current = saver.current;
        if (current?.current.kind !== "conflict") return;
        // What was typed since the conflict too.
        const mine = current.text;
        await current.useTheirs();
        setTheirsDraft(mine);
      },
      keepCode: (carry, focus) => {
        const current = editorRef.current;
        if (current) keepCodeBlocks(current, carry, focus);
      },
    }),
    [],
  );

  const drop = useFileDrop({
    label: "Drop files to add to the description",
    enabled: filesEnabled && offer === null,
    onFiles: (picked) => {
      const at = dropAt.current;
      dropAt.current = null;
      inserter.current?.insert(picked, at === null ? {} : { at });
    },
  });

  const caretStyle = useCaretAnchor(editor, trigger, box);

  return (
    <div className="relative" ref={setBox} {...drop.dropProps}>
      {offer ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1">
            You have unsaved changes from{" "}
            {new Date(offer.at).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            .
          </span>
          <Button
            onClick={() => {
              setOffer(null);
              editor?.setEditable(true);
              saver.current?.adopt(offer);
            }}
            size="xs"
            type="button"
          >
            Restore
          </Button>
          <Button
            onClick={() => {
              setOffer(null);
              clearStoredDraft(board, id);
              editor?.setEditable(true);
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            Discard
          </Button>
        </div>
      ) : null}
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
      {theirsDraft !== null ? (
        <div className="mt-2 rounded-md border border-border p-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Your draft</span>
            <span className="flex items-center gap-1">
              <CopyButton label="Copy text" size="icon-xs" value={theirsDraft} variant="ghost" />
              <Button onClick={() => setTheirsDraft(null)} size="xs" type="button" variant="ghost">
                Close
              </Button>
            </span>
          </div>
          <pre className="max-h-64 overflow-y-auto font-sans text-sm whitespace-pre-wrap">
            {theirsDraft}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
