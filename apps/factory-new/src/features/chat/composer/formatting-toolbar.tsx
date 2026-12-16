// The formatting row (Aa in the footer shows it): one toggle per format, each with its shortcut.
// After t3code@cba2f06 apps/web/src/components/BranchToolbar.tsx (vertical group separators).
// After t3code@cba2f06 apps/web/src/components/chat/PanelLayoutControls.tsx (stock ghost toggles).
import { Kbd, KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { Separator } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/separator";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import {
  BoldIcon,
  CodeIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  type LucideIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  TextQuoteIcon,
} from "lucide-react";
import { Fragment } from "react";

interface Tool {
  id: string;
  label: string;
  icon: LucideIcon;
  keys: string[];
  isActive: (editor: Editor) => boolean;
  /** Absent for the link tool, which opens the link popover instead. */
  run?: (editor: Editor) => void;
  /** Starts a new group (a thin divider before it). */
  group?: boolean;
}

const TOOLS: Tool[] = [
  {
    id: "bold",
    label: "Bold",
    icon: BoldIcon,
    keys: ["Mod", "B"],
    isActive: (e) => e.isActive("bold"),
    run: (e) => e.chain().focus().toggleBold().run(),
  },
  {
    id: "italic",
    label: "Italic",
    icon: ItalicIcon,
    keys: ["Mod", "I"],
    isActive: (e) => e.isActive("italic"),
    run: (e) => e.chain().focus().toggleItalic().run(),
  },
  {
    id: "strike",
    label: "Strikethrough",
    icon: StrikethroughIcon,
    keys: ["Mod", "Shift", "X"],
    isActive: (e) => e.isActive("strike"),
    run: (e) => e.chain().focus().toggleStrike().run(),
  },
  {
    id: "code",
    label: "Code",
    icon: CodeIcon,
    keys: ["Mod", "Shift", "C"],
    isActive: (e) => e.isActive("code"),
    run: (e) => e.chain().focus().toggleCode().run(),
  },
  {
    id: "link",
    label: "Link",
    icon: LinkIcon,
    keys: ["Mod", "Shift", "U"],
    isActive: (e) => e.isActive("link"),
  },
  {
    id: "orderedList",
    label: "Numbered list",
    icon: ListOrderedIcon,
    keys: ["Mod", "Shift", "7"],
    isActive: (e) => e.isActive("orderedList"),
    run: (e) => e.chain().focus().toggleOrderedList().run(),
    group: true,
  },
  {
    id: "bulletList",
    label: "Bulleted list",
    icon: ListIcon,
    keys: ["Mod", "Shift", "8"],
    isActive: (e) => e.isActive("bulletList"),
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: "blockquote",
    label: "Quote",
    icon: TextQuoteIcon,
    keys: ["Mod", "Shift", "9"],
    isActive: (e) => e.isActive("blockquote"),
    run: (e) => e.chain().focus().toggleBlockquote().run(),
    group: true,
  },
  {
    id: "codeBlock",
    label: "Code block",
    icon: SquareCodeIcon,
    keys: ["Mod", "Alt", "Shift", "C"],
    isActive: (e) => e.isActive("codeBlock"),
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
];

/** ⌘ ⌥ ⇧ on Apple devices, words elsewhere. The toolbar only renders in the browser. */
function keyLabel(key: string): string {
  const apple =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (key === "Mod") return apple ? "⌘" : "Ctrl";
  if (key === "Alt") return apple ? "⌥" : "Alt";
  if (key === "Shift") return apple ? "⇧" : "Shift";
  return key;
}

function ToolLabel({ tool }: { tool: Tool }) {
  return (
    <span className="flex items-center gap-2">
      {tool.label}
      <KbdGroup>
        {tool.keys.map((key) => (
          <Kbd key={key}>{keyLabel(key)}</Kbd>
        ))}
      </KbdGroup>
    </span>
  );
}

function activeFormats(editor: Editor | null): Record<string, boolean> {
  const active: Record<string, boolean> = {};
  for (const tool of TOOLS) active[tool.id] = editor ? tool.isActive(editor) : false;
  return active;
}

export function FormattingToolbar({
  editor,
  onLink,
}: {
  editor: Editor | null;
  onLink: () => void;
}) {
  const active = useEditorState({ editor, selector: ({ editor: e }) => activeFormats(e) });
  return (
    <div
      aria-label="Formatting"
      className="flex items-center gap-0.5 overflow-x-auto border-b border-border/60 px-2 py-1"
      role="toolbar"
    >
      {TOOLS.map((tool) => {
        const Icon = tool.icon;
        return (
          <Fragment key={tool.id}>
            {tool.group ? (
              <Separator aria-hidden="true" orientation="vertical" className="mx-1 h-4" />
            ) : null}
            <SharedTooltipTrigger
              label={<ToolLabel tool={tool} />}
              render={
                <Toggle
                  aria-label={tool.label}
                  disabled={!editor}
                  onMouseDown={(event) => event.preventDefault()}
                  onPressedChange={() => {
                    if (!editor) return;
                    if (tool.run) tool.run(editor);
                    else onLink();
                  }}
                  pressed={active?.[tool.id] ?? false}
                  size="sm"
                  variant="ghost"
                />
              }
            >
              <Icon />
            </SharedTooltipTrigger>
          </Fragment>
        );
      })}
    </div>
  );
}
